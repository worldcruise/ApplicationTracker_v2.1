-- Shared revision behavior for settings, Candidate Profiles and Applications.
create function private.touch_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.revision := old.revision + 1;
    new.updated_at := clock_timestamp();
    return new;
end;
$$;

-- JSON strings may be empty. A missing key or JSON null is a different value.
create function private.has_string_fields(p_object jsonb, p_fields text[])
returns boolean
language sql immutable
set search_path = ''
as $$
    select jsonb_typeof(p_object) = 'object' and not exists (
        select 1 from unnest(p_fields) as fields(key)
        where jsonb_typeof(p_object -> key) is distinct from 'string'
    );
$$;

-- Keep the TDD 7.2 payload intact. Legacy languages, skills and websites
-- have array contracts but no specified item schema.
create function private.valid_candidate_profile(p_profile jsonb)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
    item jsonb;
begin
    if jsonb_typeof(p_profile) is distinct from 'object' then
        return false;
    end if;
    if (p_profile - array[
        'profileName', 'nameData', 'addressData', 'contactData', 'jobData',
        'educationData', 'languageData', 'skillsData', 'resumeData',
        'websiteData', 'employmentData'
    ]) <> '{}'::jsonb then
        return false;
    end if;

    if (
        jsonb_typeof(p_profile -> 'profileName') = 'string'
        and private.has_string_fields(p_profile -> 'nameData', array['firstName', 'lastName'])
        and jsonb_typeof(p_profile #> '{nameData,preferredName}') = 'boolean'
        and private.has_string_fields(p_profile -> 'addressData',
            array['line1', 'city', 'state', 'postalCode', 'country'])
        and private.has_string_fields(p_profile -> 'contactData',
            array['phoneDeviceType', 'phoneCountryCode', 'phoneNumber', 'email'])
        and jsonb_typeof(p_profile -> 'jobData') = 'array'
        and jsonb_typeof(p_profile -> 'educationData') = 'array'
        and jsonb_typeof(p_profile -> 'languageData') = 'array'
        and jsonb_typeof(p_profile -> 'skillsData') = 'array'
        and private.has_string_fields(p_profile -> 'resumeData',
            array['resumeBase64', 'fileName', 'dateUploaded'])
        and jsonb_typeof(p_profile #> '{resumeData,fileSize}') = 'number'
        and jsonb_typeof(p_profile #> '{websiteData,websites}') = 'array'
        and private.has_string_fields(p_profile -> 'employmentData', array['gender', 'ethnicity'])
    ) is not true then
        return false;
    end if;
    if (p_profile #>> '{resumeData,fileSize}')::numeric < 0 then
        return false;
    end if;

    for item in select value from jsonb_array_elements(p_profile -> 'jobData') loop
        if not private.has_string_fields(item, array[
            'id', 'jobTitle', 'company', 'location', 'startDate', 'endDate', 'description'
        ]) or jsonb_typeof(item -> 'currentlyWorkHere') is distinct from 'boolean' then
            return false;
        end if;
    end loop;
    for item in select value from jsonb_array_elements(p_profile -> 'educationData') loop
        if not private.has_string_fields(item, array[
            'id', 'degreeName', 'school', 'degree', 'fieldOfStudy', 'startDate', 'endDate', 'gpa'
        ]) or jsonb_typeof(item -> 'currentlyAttending') is distinct from 'boolean' then
            return false;
        end if;
    end loop;
    return true;
end;
$$;

revoke all on function private.touch_revision(), private.has_string_fields(jsonb, text[]),
    private.valid_candidate_profile(jsonb) from public, anon, authenticated, service_role;

create table public.candidate_profiles (
    id text primary key default gen_random_uuid()::text,
    user_id uuid not null references auth.users(id) on delete cascade,
    display_name text not null,
    profile_data jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    revision bigint not null default 1 check (revision >= 1),
    constraint candidate_profiles_valid_payload check (private.valid_candidate_profile(profile_data)),
    constraint candidate_profiles_owner_id_unique unique (user_id, id),
    constraint candidate_profiles_one_per_user unique (user_id)
);

create trigger candidate_profile_touch before update on public.candidate_profiles
for each row execute function private.touch_revision();

alter table public.candidate_profiles enable row level security;
revoke all on public.candidate_profiles from public, anon, authenticated, service_role;
grant select on public.candidate_profiles to authenticated;
create policy read_own_candidate on public.candidate_profiles
    for select to authenticated using (
        user_id = (select auth.uid()) and (select private.is_approved_user())
        and (select private.has_active_session())
    );
create policy admin_read_candidates on public.candidate_profiles
    for select to authenticated using (
        (select private.is_admin()) and (select private.has_active_session())
    );

-- No caller-supplied user ID, record ID, timestamps or initial revision.
create function public.create_candidate_profile(p_profile jsonb)
returns public.candidate_profiles
language plpgsql security definer
set search_path = ''
as $$
declare
    v_user uuid := private.require_active_candidate(auth.uid(), (auth.jwt() ->> 'session_id')::uuid);
    v_saved public.candidate_profiles;
begin
    insert into public.candidate_profiles (user_id, display_name, profile_data)
    values (v_user, p_profile ->> 'profileName', p_profile)
    on conflict (user_id) do nothing
    returning * into v_saved;
    if not found then
        raise exception 'PROFILE_ALREADY_EXISTS' using errcode = '23505';
    end if;
    return v_saved;
end;
$$;

create function public.update_candidate_profile(p_expected_revision bigint, p_profile jsonb)
returns public.candidate_profiles
language plpgsql security definer
set search_path = ''
as $$
declare
    v_user uuid := private.require_active_candidate(auth.uid(), (auth.jwt() ->> 'session_id')::uuid);
    v_saved public.candidate_profiles;
begin
    if p_expected_revision is null or p_expected_revision < 1 then
        raise exception 'Invalid expected revision' using errcode = '22023';
    end if;
    -- Compare and write in one statement. Only the trigger advances revision.
    update public.candidate_profiles
    set display_name = p_profile ->> 'profileName', profile_data = p_profile
    where user_id = v_user and revision = p_expected_revision
    returning * into v_saved;
    if found then
        return v_saved;
    end if;
    if exists (select 1 from public.candidate_profiles where user_id = v_user) then
        raise exception 'REVISION_CONFLICT' using errcode = 'PT409';
    end if;
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002';
end;
$$;

revoke all on function public.create_candidate_profile(jsonb),
    public.update_candidate_profile(bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_candidate_profile(jsonb),
    public.update_candidate_profile(bigint, jsonb) to authenticated;

-- Retain shared preferences for MVP settings. Directory handles stay local.
create table public.user_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    shared_preferences jsonb not null default '{}'::jsonb
        check (jsonb_typeof(shared_preferences) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    revision bigint not null default 1 check (revision >= 1)
);

create trigger user_settings_touch before update on public.user_settings
for each row execute function private.touch_revision();

create function private.handle_new_user_settings()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
    insert into public.user_settings (user_id) values (new.id)
    on conflict (user_id) do nothing;
    return new;
end;
$$;

revoke all on function private.handle_new_user_settings()
    from public, anon, authenticated, service_role;
create trigger on_auth_user_settings_created after insert on auth.users
for each row execute function private.handle_new_user_settings();

insert into public.user_settings (user_id)
select id from auth.users on conflict (user_id) do nothing;

alter table public.user_settings enable row level security;
revoke all on public.user_settings from public, anon, authenticated, service_role;
grant select, update (shared_preferences) on public.user_settings to authenticated;
create policy settings_active_account on public.user_settings
    as restrictive for all to authenticated
    using ((select private.is_approved_user()) and (select private.has_active_session()));
create policy own_settings on public.user_settings
    for all to authenticated
    using (user_id = (select auth.uid()) and not (select private.is_admin()))
    with check (user_id = (select auth.uid()) and not (select private.is_admin()));
create policy admin_read_settings on public.user_settings
    for select to authenticated using ((select private.is_admin()));
