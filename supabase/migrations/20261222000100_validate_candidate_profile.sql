-- BE-01B. Both authenticated RPCs write through candidate_profiles_valid_payload.
-- Replace its predicate without rewriting existing data or changing any RPC ACL.
-- Keep the private helpers inaccessible to API roles.
create function private.profile_text(value jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
    select jsonb_typeof(value) = 'string' and (value #>> '{}') !~*
        '^\s*(data:[^,]*;base64,|JVBERi0[A-Za-z0-9+/]{8}|UEsDB[A-Za-z0-9+/]{10})';
$$;

create function private.profile_fields(value jsonb, strings text[], other text[] default '{}')
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
    field text;
begin
    if jsonb_typeof(value) is distinct from 'object' then
        return false;
    end if;
    if not (value ?& (strings || other)) or value - (strings || other) <> '{}'::jsonb then
        return false;
    end if;
    foreach field in array strings loop
        if private.profile_text(value -> field) is not true then
            return false;
        end if;
    end loop;
    return true;
end;
$$;

create function private.profile_months(item jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
    select (item ->> 'startDate') ~ '^([0-9]{4}-(0[1-9]|1[0-2]))?$'
       and (item ->> 'endDate') ~ '^([0-9]{4}-(0[1-9]|1[0-2]))?$'
       and (item ->> 'endDate' = '' or item ->> 'startDate' <= item ->> 'endDate');
$$;

-- Require an HTTP(S) address with a host, no user information, and a valid port.
create function private.profile_website(value jsonb)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
    url text := value #>> '{}';
    parts text[];
    hostname text;
begin
    if private.profile_text(value) is not true or url ~ '[[:space:][:cntrl:]\\<>"]|%(?![a-fA-F0-9]{2})' then
        return false;
    end if;
    parts := regexp_match(url, '^https?://(\[[0-9a-f:.]+\]|[^:/?#@]+)(?::([0-9]{1,5}))?(?:[/?#]|$)', 'i');
    if parts is null or parts[2]::integer > 65535 then
        return false;
    end if;
    hostname := parts[1];
    if left(hostname, 1) = '[' then
        return family(trim(both '[]' from hostname)::inet) = 6;
    end if;
    hostname := regexp_replace(hostname, '\.$', '');
    if hostname ~ '^[0-9.]+$' then
        return family(hostname::inet) = 4;
    end if;
    return length(hostname) between 1 and 253 and not exists (
        select 1 from unnest(string_to_array(hostname, '.')) as labels(label)
        where label !~ '^[[:alnum:]]([[:alnum:]-]{0,61}[[:alnum:]])?$'
    );
exception when invalid_text_representation then
    return false;
end;
$$;

create or replace function private.valid_candidate_profile(p_profile jsonb)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
    item jsonb;
    file_size numeric;
begin
    -- Validate container types before array iteration, subtraction or casts.
    if (
        private.profile_fields(p_profile, '{profileName}',
            '{nameData,addressData,contactData,jobData,educationData,languageData,skillsData,resumeData,websiteData,employmentData}')
        and private.profile_fields(p_profile -> 'nameData', '{firstName,lastName}', '{preferredName}')
        and jsonb_typeof(p_profile #> '{nameData,preferredName}') = 'boolean'
        and private.profile_fields(p_profile -> 'addressData', '{line1,city,state,postalCode,country}')
        and private.profile_fields(p_profile -> 'contactData', '{phoneDeviceType,phoneCountryCode,phoneNumber,email}')
        and private.profile_fields(p_profile -> 'resumeData', '{fileName,dateUploaded,resumeBase64}', '{fileSize}')
        and jsonb_typeof(p_profile #> '{resumeData,fileSize}') = 'number'
        and p_profile #>> '{resumeData,resumeBase64}' = ''
        and p_profile -> 'employmentData' = '{"gender":"","ethnicity":""}'::jsonb
        and private.profile_fields(p_profile -> 'websiteData', '{}', '{websites}')
        and jsonb_typeof(p_profile #> '{websiteData,websites}') = 'array'
        and jsonb_typeof(p_profile -> 'jobData') = 'array'
        and jsonb_typeof(p_profile -> 'educationData') = 'array'
        and jsonb_typeof(p_profile -> 'languageData') = 'array'
        and jsonb_typeof(p_profile -> 'skillsData') = 'array'
    ) is not true then
        return false;
    end if;

    file_size := (p_profile #>> '{resumeData,fileSize}')::numeric;
    if file_size not between 0 and 9007199254740991 or file_size <> trunc(file_size)
       or p_profile ->> 'profileName' !~ '\S'
       or p_profile #>> '{nameData,firstName}' !~ '\S'
       or p_profile #>> '{nameData,lastName}' !~ '\S'
       or p_profile #>> '{contactData,email}' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
       or p_profile #>> '{contactData,phoneNumber}' !~ '^[+()0-9 .-]*$'
       or jsonb_array_length(p_profile -> 'skillsData') > 25 then
        return false;
    end if;
    for item in select value from jsonb_array_elements(p_profile -> 'jobData') loop
        if (
            private.profile_fields(item, '{id,jobTitle,company,location,startDate,endDate,description}',
                '{currentlyWorkHere}')
            and jsonb_typeof(item -> 'currentlyWorkHere') = 'boolean'
            and item ->> 'company' ~ '\S' and item ->> 'jobTitle' ~ '\S'
            and private.profile_months(item)
        ) is not true then return false; end if;
    end loop;
    for item in select value from jsonb_array_elements(p_profile -> 'educationData') loop
        if (
            private.profile_fields(item, '{id,degreeName,school,degree,fieldOfStudy,startDate,endDate,gpa}',
                '{currentlyAttending}')
            and jsonb_typeof(item -> 'currentlyAttending') = 'boolean'
            and item ->> 'school' ~ '\S' and private.profile_months(item)
        ) is not true then return false; end if;
    end loop;
    for item in select value from jsonb_array_elements(p_profile -> 'languageData') loop
        if (
            private.profile_fields(item, '{language,proficiency}', '{fluent}')
            and jsonb_typeof(item -> 'fluent') = 'boolean' and item ->> 'language' ~ '\S'
        ) is not true then return false; end if;
    end loop;
    for item in select value from jsonb_array_elements(p_profile -> 'skillsData') loop
        if private.profile_text(item) is not true then return false; end if;
    end loop;
    for item in select value from jsonb_array_elements(p_profile #> '{websiteData,websites}') loop
        if private.profile_website(item) is not true then return false; end if;
    end loop;
    return true;
end;
$$;

revoke all on function private.profile_text(jsonb), private.profile_fields(jsonb, text[], text[]),
    private.profile_months(jsonb), private.profile_website(jsonb), private.valid_candidate_profile(jsonb)
    from public, anon, authenticated, service_role;
