-- TDD 5.3. The comparison key is derived from the original employer name.
create function private.normalize_company_name(p_company text)
returns text
language sql
immutable strict parallel safe
set search_path = ''
as $$
    with cleaned as (
        select btrim(regexp_replace(
            lower(normalize(p_company, NFKC) collate pg_catalog."und-x-icu"),
            '[[:punct:][:space:]]+', ' ', 'g'
        )) as name
    )
    -- Punctuation splits L.L.C. into three tokens. Only complete trailing
    -- tokens are suffixes, including consecutive suffixes such as "Co., Ltd".
    select regexp_replace(
        name,
        '(^| )((llc|l l c|inc|incorporated|corp|corporation|co|company|ltd|limited|plc|gmbh)( |$))+$',
        ''
    )
    from cleaned;
$$;

revoke all on function private.normalize_company_name(text)
    from public, anon, authenticated, service_role;
