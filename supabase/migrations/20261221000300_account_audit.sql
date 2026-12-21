-- DB-02 replacement for the missing audit DDL. Preserve the fields used
-- by v2.2 0003 and retain actor/target UUIDs even after Auth user deletion.
-- Approval is a restricted database operation pending the admin RPC design.
create table public.account_access_audit (
    id uuid primary key default gen_random_uuid(),
    actor_user_id uuid not null,
    target_user_id uuid not null,
    action text not null,
    previous_role text not null,
    new_role text not null,
    previous_status text not null,
    new_status text not null,
    created_at timestamptz not null default now()
);

create index idx_account_audit_target_date
    on public.account_access_audit (target_user_id, created_at desc);

alter table public.account_access_audit enable row level security;
revoke all on public.account_access_audit from public, anon, authenticated, service_role;
grant select on public.account_access_audit to authenticated;
create policy admin_read_audit on public.account_access_audit
    for select to authenticated
    using ((select private.is_admin()) and (select private.has_active_session()));

create function private.prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception 'Account audit history is immutable' using errcode = '42501';
end;
$$;

revoke all on function private.prevent_audit_mutation()
    from public, anon, authenticated, service_role;
create trigger prevent_account_audit_mutation
before update or delete or truncate on public.account_access_audit
for each statement execute function private.prevent_audit_mutation();

create function private.audit_account_access()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    v_actor uuid := auth.uid();
    v_owner_review boolean := v_actor is null;
begin
    -- The previous row's reviewer is historical data. A pilot operator must
    -- supply the actor separately for each change in the same transaction.
    if v_owner_review then
        if current_user <> pg_get_userbyid((select relowner from pg_class where oid = tg_relid)) then
            raise exception 'Database owner required' using errcode = '42501';
        end if;
        v_actor := nullif(current_setting('app.review_actor_id', true), '')::uuid;
        if v_actor is null then
            raise exception 'Explicit review actor required' using errcode = '42501';
        end if;
        perform set_config('app.review_actor_id', '', true);
    elsif not private.has_active_session() then
        raise exception 'Active administrator session required' using errcode = '42501';
    end if;

    perform 1 from public.account_access
    where user_id = v_actor and role = 'admin' and status = 'approved'
    for share;
    if not found then
        -- v2.2 0003 bootstrap: only the first verified, pending account may
        -- be promoted by the database owner before an administrator exists.
        if not v_owner_review or v_actor <> old.user_id
           or old.role <> 'user' or old.status <> 'pending'
           or new.role <> 'admin' or new.status <> 'approved' then
            raise exception 'Approved administrator required' using errcode = '42501';
        end if;
        perform pg_advisory_xact_lock(61422, 1);
        if exists (select 1 from public.account_access where role = 'admin')
           or not exists (select 1 from auth.users where id = v_actor and email_confirmed_at is not null) then
            raise exception 'First administrator bootstrap denied' using errcode = '42501';
        end if;
    end if;

    new.reviewed_by := v_actor;
    new.reviewed_at := clock_timestamp();
    insert into public.account_access_audit (
        actor_user_id, target_user_id, action,
        previous_role, new_role, previous_status, new_status, created_at
    ) values (
        v_actor, old.user_id,
        case when old.role = 'user' and new.role = 'admin' then 'promote'
             else 'access_change' end,
        old.role, new.role, old.status, new.status, new.reviewed_at
    );

    -- A changed role or approval must acquire a fresh lease.
    delete from private.account_sessions where user_id = old.user_id;
    return new;
end;
$$;

revoke all on function private.audit_account_access()
    from public, anon, authenticated, service_role;
create trigger audit_account_access
before update of role, status on public.account_access
for each row when (old.role is distinct from new.role or old.status is distinct from new.status)
execute function private.audit_account_access();
