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

-- Validate the encoded portion of an xn-- DNS label (RFC 3492, section 6).
-- Only the decoded length and insertion index are needed. No conversion of
-- the stored hostname, extension dependency or network lookup is involved.
create function private.profile_punycode(label text)
returns boolean
language plpgsql immutable strict
set search_path = ''
as $$
declare
    payload text := substr(lower(label collate pg_catalog."C"), 5);
    delimiter integer := strpos(reverse(payload), '-');
    decoded integer := 0;
    pos integer := 1;
    codepoint integer := 128;
    bias integer := 72;
    idx bigint := 0;
    previous bigint;
    weight bigint;
    k integer;
    digit integer;
    threshold integer;
    delta bigint;
begin
    if length(label) > 63 or payload !~ '^[a-z0-9-]+$' then return false; end if;
    if delimiter > 0 then
        decoded := length(payload) - delimiter;
        if decoded = 0 or delimiter = 1 then return false; end if;
        pos := decoded + 2;
    end if;

    while pos <= length(payload) loop
        previous := idx;
        weight := 1;
        k := 36;
        loop
            if pos > length(payload) then return false; end if;
            digit := strpos('abcdefghijklmnopqrstuvwxyz0123456789', substr(payload, pos, 1)) - 1;
            if digit < 0 then return false; end if;
            pos := pos + 1;
            idx := idx + digit * weight;
            threshold := greatest(1, least(26, k - bias));
            exit when digit < threshold;
            weight := weight * (36 - threshold);
            k := k + 36;
        end loop;

        decoded := decoded + 1;
        codepoint := codepoint + idx / decoded;
        -- Reject C1 controls, non-scalars and characters forbidden in a host.
        if codepoint < 160 or codepoint > 1114111 or codepoint between 55296 and 57343
           or codepoint in (65279, 65533) then return false; end if;

        -- Bias adaptation for the next variable-length integer.
        delta := (idx - previous) / (case when previous = 0 then 700 else 2 end);
        delta := delta + delta / decoded;
        bias := 0;
        while delta > 455 loop
            delta := delta / 35;
            bias := bias + 36;
        end loop;
        bias := bias + 36 * delta / (delta + 38);
        idx := idx % decoded + 1;
    end loop;
    return true;
exception when numeric_value_out_of_range then
    return false;
end;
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
    labels text[];
    n integer;
    component text;
begin
    if private.profile_text(value) is not true or url ~ '[[:space:][:cntrl:]\\<>"]|%(?![a-fA-F0-9]{2})' then
        return false;
    end if;
    parts := regexp_match(url,
        '^https?://(\[[0-9a-f:.]+\]|[^\[\]:/?#@]+)(?::0*([0-9]{0,5}))?(?:[/?#]|$)', 'i');
    if parts is null or nullif(parts[2], '')::integer > 65535 then
        return false;
    end if;
    hostname := parts[1];
    if left(hostname, 1) = '[' then
        return family(trim(both '[]' from hostname)::inet) = 6;
    end if;

    -- Decode the host only. Preserve the original URL in the profile.
    if strpos(hostname, '%') > 0 then
        select convert_from(decode(string_agg(coalesce(m[1], encode(convert_to(m[2], 'UTF8'), 'hex')),
                                             '' order by pos), 'hex'), 'UTF8')
        into hostname
        from regexp_matches(hostname, '%([0-9a-fA-F]{2})|(.)', 'g') with ordinality as bytes(m, pos);
    end if;
    -- Normalize width variants and internationalized dot separators before
    -- checking the final label. A single root dot is legal.
    hostname := replace(normalize(hostname, NFKC), U&'\3002', '.');
    hostname := regexp_replace(hostname, '\.$', '');
    labels := string_to_array(hostname, '.');
    n := cardinality(labels);
    if n = 0 or '' = any(labels) then return false; end if;

    -- The URL parser treats a numeric final label as an IPv4 candidate.
    -- A mixed DNS name cannot fall through once this branch is selected.
    if labels[n] ~* '^([0-9]+|0x[0-9a-f]*)$' then
        if n > 4 then return false; end if;
        for i in 1..n loop
            component := labels[i];
            if component ~* '^0x[0-9a-f]*$' then
                if length(component) = 2 then component := '0'; end if;
            elsif component ~ '^0[0-7]+$' then
                component := '0o' || substr(component, 2);
            elsif component !~ '^(0|[1-9][0-9]*)$' then
                return false;
            end if;
            -- A shortened address gives the last component the remaining bytes.
            if component::bigint >= (case when i < n then 256 else 256 ^ (5 - n) end) then
                return false;
            end if;
        end loop;
        return true;
    end if;

    return length(hostname) <= 253 and not exists (
        select 1 from unnest(labels) as dns(label)
        where label collate pg_catalog."und-x-icu" !~ '^[[:alnum:]]([[:alnum:]-]{0,61}[[:alnum:]])?$'
           or (label ~* '^xn--' and not private.profile_punycode(label))
    );
exception when invalid_text_representation or numeric_value_out_of_range or character_not_in_repertoire then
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
    -- String.prototype.trim uses ECMAScript WhiteSpace and LineTerminator.
    -- Trim for the nonblank test only. The API stores the original name.
    trim_chars constant text :=
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005'
        || U&'\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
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
       or btrim(p_profile ->> 'profileName', trim_chars) = ''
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
    private.profile_months(jsonb), private.profile_punycode(text), private.profile_website(jsonb),
    private.valid_candidate_profile(jsonb)
    from public, anon, authenticated, service_role;
