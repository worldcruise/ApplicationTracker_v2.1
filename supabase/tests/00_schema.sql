-- Run each test file in its own session as the migration owner.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    relation regclass;
    routine regprocedure;
begin
    foreach relation in array array[
        'public.profiles'::regclass, 'public.account_access', 'public.account_access_audit',
        'public.candidate_profiles', 'public.application_records', 'public.record_events',
        'public.user_settings', 'private.account_sessions'
    ] loop
        assert (select relrowsecurity from pg_class where oid = relation),
            format('RLS missing on %s', relation);
        assert not has_table_privilege('anon', relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
            and not has_any_column_privilege('anon', relation, 'SELECT, INSERT, UPDATE'),
            format('Anonymous data privileges on %s', relation);
        assert not has_table_privilege('authenticated', relation, 'INSERT, UPDATE, DELETE, TRUNCATE')
            and not has_any_column_privilege('authenticated', relation, 'INSERT'),
            format('Direct mutation granted on %s', relation);
        if relation not in ('public.profiles'::regclass, 'public.user_settings'::regclass) then
            assert not has_any_column_privilege('authenticated', relation, 'UPDATE'),
                format('Direct column update granted on %s', relation);
        end if;
        assert not has_table_privilege('service_role', relation, 'INSERT, UPDATE, DELETE, TRUNCATE'),
            format('Direct service mutation on %s', relation);
    end loop;

    assert not has_table_privilege('authenticated', 'private.account_sessions', 'SELECT');
    assert not has_table_privilege('service_role', 'private.account_sessions', 'SELECT');
    assert not has_column_privilege('authenticated', 'public.profiles', 'email', 'UPDATE');
    assert not has_column_privilege('authenticated', 'public.user_settings', 'revision', 'UPDATE');

    assert not exists (
        select 1 from pg_tables
        where schemaname in ('public', 'private') and tablename in (
            'job_records', 'meeting_records', 'resume_documents', 'document_assets',
            'mutation_receipts', 'record_identity_aliases', 'workspaces'
        )
    ), 'Unexpected legacy or workspace table';

    assert (select attgenerated = 's' and attnotnull from pg_attribute
            where attrelid = 'public.application_records'::regclass and attname = 'company_key');
    assert not exists (
        select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid
        where c.conrelid = 'public.application_records'::regclass
          and c.contype = 'f' and a.attname = 'source_queue_id' and a.attnum = any(c.conkey)
    ), 'Local queue ID must not have a foreign key';

    foreach routine in array array[
        'public.acquire_account_session()'::regprocedure, 'public.heartbeat_account_session()',
        'public.release_account_session()', 'public.create_candidate_profile(jsonb)',
        'public.update_candidate_profile(bigint,jsonb)'
    ] loop
        assert has_function_privilege('authenticated', routine, 'EXECUTE')
            and not has_function_privilege('anon', routine, 'EXECUTE')
            and not has_function_privilege('service_role', routine, 'EXECUTE'),
            format('Unexpected grants on %s', routine);
        assert (select prosecdef and proconfig @> array['search_path=""']
                from pg_proc where oid = routine), format('Unsafe function %s', routine);
    end loop;

    assert to_regprocedure('public.confirm_job_submission(jsonb)') is null,
        'The original client-callable overload must be absent';
    routine := 'public.confirm_job_submission(uuid,uuid,jsonb)'::regprocedure;
    assert has_function_privilege('service_role', routine, 'EXECUTE');
    assert not has_function_privilege('anon', routine, 'EXECUTE');
    assert not has_function_privilege('authenticated', routine, 'EXECUTE');
    assert (select prosecdef and proconfig @> array['search_path=""']
            from pg_proc where oid = routine);
    assert not exists (
        select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
        where p.oid = routine and acl.privilege_type = 'EXECUTE'
          and acl.grantee not in (p.proowner, 'service_role'::regrole)
    ), 'Unexpected confirmation privilege';
    assert not has_function_privilege('authenticated', 'private.require_active_candidate(uuid,uuid)', 'EXECUTE');
    assert not has_function_privilege('service_role', 'private.require_active_candidate(uuid,uuid)', 'EXECUTE');
    assert not has_function_privilege('authenticated', 'private.audit_account_access()', 'EXECUTE');
    foreach routine in array array[
        'private.profile_text(jsonb)'::regprocedure, 'private.profile_fields(jsonb,text[],text[])',
        'private.profile_months(jsonb)', 'private.profile_punycode(text)', 'private.profile_website(jsonb)',
        'private.valid_candidate_profile(jsonb)'
    ] loop
        assert not has_function_privilege('authenticated', routine, 'EXECUTE')
            and not has_function_privilege('anon', routine, 'EXECUTE')
            and not has_function_privilege('service_role', routine, 'EXECUTE');
        assert (select not prosecdef and proconfig @> array['search_path=""']
                from pg_proc where oid = routine);
    end loop;
end;
$$;

rollback;
