-- Session lease and RPC contracts from v2.2 0019. Only the database owner
-- can access lease rows directly. An account can check its own status first.
create table private.account_sessions (
    user_id uuid primary key references auth.users(id) on delete cascade,
    session_id uuid not null unique,
    acquired_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    expires_at timestamptz not null
);

alter table private.account_sessions enable row level security;
revoke all on private.account_sessions from public, anon, authenticated, service_role;

create function private.has_active_session()
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1 from private.account_sessions s
        where s.user_id = auth.uid()
          and s.session_id = (auth.jwt() ->> 'session_id')::uuid
          and s.expires_at > now()
    );
$$;

create function public.acquire_account_session()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
    v_session uuid := (auth.jwt() ->> 'session_id')::uuid;
    v_status text;
    v_expires timestamptz;
begin
    if v_user is null or v_session is null then
        raise exception 'Valid authenticated session required' using errcode = '28000';
    end if;

    -- Lock access before the lease, in the same order as an approval change.
    select status into v_status from public.account_access
    where user_id = v_user for share;

    if not found then
        return jsonb_build_object('acquired', false, 'reason', 'account_not_found');
    end if;
    if v_status <> 'approved' then
        return jsonb_build_object('acquired', false, 'reason', v_status);
    end if;

    insert into private.account_sessions as lease
        (user_id, session_id, acquired_at, last_seen_at, expires_at)
    values (v_user, v_session, now(), now(), now() + interval '10 minutes')
    on conflict (user_id) do update
    set session_id = excluded.session_id,
        acquired_at = case when lease.session_id = excluded.session_id
                           then lease.acquired_at else excluded.acquired_at end,
        last_seen_at = excluded.last_seen_at,
        expires_at = excluded.expires_at
    where lease.expires_at <= now() or lease.session_id = excluded.session_id
    returning expires_at into v_expires;

    if not found then
        return jsonb_build_object('acquired', false, 'reason', 'already_in_use');
    end if;
    return jsonb_build_object('acquired', true, 'expires_at', v_expires);
end;
$$;

create function public.heartbeat_account_session()
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
    update private.account_sessions
    set last_seen_at = now(), expires_at = now() + interval '10 minutes'
    where user_id = auth.uid()
      and session_id = (auth.jwt() ->> 'session_id')::uuid
      and expires_at > now()
      and private.is_approved_user();
    return found;
end;
$$;

create function public.release_account_session()
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
    delete from private.account_sessions
    where user_id = auth.uid()
      and session_id = (auth.jwt() ->> 'session_id')::uuid;
    return found;
end;
$$;

revoke all on function private.has_active_session(), public.acquire_account_session(),
    public.heartbeat_account_session(), public.release_account_session()
    from public, anon, authenticated, service_role;
grant execute on function private.has_active_session(), public.acquire_account_session(),
    public.heartbeat_account_session(), public.release_account_session()
    to authenticated;

-- Called only inside the write RPCs. Hold both rows until commit so a
-- suspension, lease release or replacement cannot race a protected write.
create function private.require_active_candidate(p_user_id uuid, p_session_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
begin
    if p_user_id is null or p_session_id is null then
        raise exception 'Authenticated candidate and session required' using errcode = '28000';
    end if;
    perform 1 from public.account_access
    where user_id = p_user_id and role = 'user' and status = 'approved'
    for share;
    if not found then
        raise exception 'Approved candidate required' using errcode = '42501';
    end if;
    perform 1 from private.account_sessions
    where user_id = p_user_id and session_id = p_session_id
      and expires_at > now()
    for share;
    if not found then
        raise exception 'Active account session required' using errcode = '42501';
    end if;
    return p_user_id;
end;
$$;

revoke all on function private.require_active_candidate(uuid, uuid)
    from public, anon, authenticated, service_role;

grant select on public.account_access, public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create policy read_own_access on public.account_access
    for select to authenticated using (user_id = (select auth.uid()));
create policy admin_read_access on public.account_access
    for select to authenticated
    using ((select private.is_admin()) and (select private.has_active_session()));

create policy profiles_active_account on public.profiles
    as restrictive for all to authenticated
    using ((select private.is_approved_user()) and (select private.has_active_session()));
create policy read_own_profile on public.profiles
    for select to authenticated using (id = (select auth.uid()));
create policy admin_read_profiles on public.profiles
    for select to authenticated using ((select private.is_admin()));
create policy edit_own_display_name on public.profiles
    for update to authenticated
    using (id = (select auth.uid())) with check (id = (select auth.uid()));
