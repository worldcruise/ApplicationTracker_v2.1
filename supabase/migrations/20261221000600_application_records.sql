create function private.valid_submission_confirmation(p_evidence jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
    select case when jsonb_typeof(p_evidence) = 'object' then
        private.has_string_fields(p_evidence, array['provider', 'method'])
        and p_evidence - array['provider', 'method'] = '{}'::jsonb
        and octet_length(p_evidence::text) <= 4096
        and (p_evidence ->> 'provider') ~ '[^[:space:]]'
        and (p_evidence ->> 'method') in (
            'provider_confirmation', 'confirmation_page', 'success_message'
        )
    else false end;
$$;

revoke all on function private.valid_submission_confirmation(jsonb)
    from public, anon, authenticated, service_role;

create table public.application_records (
    id text primary key default gen_random_uuid()::text,
    user_id uuid not null references auth.users(id) on delete cascade,
    candidate_id text not null,
    -- IndexedDB owns the queue. Its ID survives as a per-user retry key.
    source_queue_id text not null check (source_queue_id ~ '^[^[:space:]]+$'),
    company text not null,
    company_key text collate "C" generated always as
        (private.normalize_company_name(company)) stored not null check (company_key <> ''),
    role text not null check (role ~ '[^[:space:]]'),
    description text not null check (description ~ '[^[:space:]]'),
    salary text not null,
    url text not null check (url ~* '^https?://[^/?#[:space:]]+[^[:space:]]*$'),
    application_url text not null check (application_url ~* '^https?://[^/?#[:space:]]+[^[:space:]]*$'),
    status text not null default 'applied'
        check (status in ('applied', 'screen', 'interview', 'offer', 'rejected', 'archived')),
    submission_confirmation jsonb not null
        check (private.valid_submission_confirmation(submission_confirmation)),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    deleted_at timestamptz,
    revision bigint not null default 1 check (revision >= 1),
    constraint application_candidate_owner_fk foreign key (user_id, candidate_id)
        references public.candidate_profiles (user_id, id) on delete restrict,
    constraint application_owner_candidate_id_unique unique (user_id, candidate_id, id),
    -- Unconditional uniqueness includes archived and soft-deleted records.
    constraint uq_application_user_company unique (user_id, company_key),
    constraint uq_application_user_source_queue unique (user_id, source_queue_id)
);

create index idx_applications_user_date on public.application_records (user_id, created_at desc, id);
create trigger application_record_touch before update on public.application_records
for each row execute function private.touch_revision();

create table public.record_events (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    candidate_id text not null,
    record_type text not null check (record_type = 'application'),
    record_id text not null,
    event_type text not null check (event_type = 'submission_confirmed'),
    event_data jsonb not null default '{}'::jsonb check (jsonb_typeof(event_data) = 'object'),
    created_at timestamptz not null default now(),
    constraint record_event_candidate_fk foreign key (user_id, candidate_id)
        references public.candidate_profiles (user_id, id) on delete restrict,
    constraint record_event_application_fk foreign key (user_id, candidate_id, record_id)
        references public.application_records (user_id, candidate_id, id) on delete restrict,
    constraint record_event_once unique (user_id, record_id, event_type)
);

create index idx_record_events_user_date on public.record_events (user_id, created_at desc);

-- Protect history even during maintenance. Retain the v2.2 Auth account
-- deletion cascade, which runs after the parent user row has been removed.
create function private.prevent_event_mutation()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        if not exists (select 1 from auth.users where id = old.user_id) then
            return old;
        end if;
    end if;
    raise exception 'Record events are append-only' using errcode = '42501';
end;
$$;

revoke all on function private.prevent_event_mutation()
    from public, anon, authenticated, service_role;
create trigger protect_event_history before update or delete on public.record_events
for each row execute function private.prevent_event_mutation();
create trigger prevent_event_truncation before truncate on public.record_events
for each statement execute function private.prevent_event_mutation();

-- Both tables are read-only to clients. Only the confirmation operation can
-- append an Application and its event. Admin profile access stops at profiles.
alter table public.application_records enable row level security;
alter table public.record_events enable row level security;
revoke all on public.application_records, public.record_events
    from public, anon, authenticated, service_role;
grant select on public.application_records, public.record_events to authenticated;

create policy read_own_applications on public.application_records
    for select to authenticated using (
        user_id = (select auth.uid()) and (select private.is_approved_user())
        and (select private.has_active_session())
    );
create policy read_own_events on public.record_events
    for select to authenticated using (
        user_id = (select auth.uid()) and (select private.is_approved_user())
        and (select private.has_active_session())
    );
