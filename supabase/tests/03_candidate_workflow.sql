-- End-to-end database workflow in a transaction on a disposable project.
begin;
set local plpgsql.check_asserts = on;

insert into auth.users (id, email, email_confirmed_at) values
    ('30000000-0000-4000-8000-000000000001', 'db03-one@example.invalid', now()),
    ('30000000-0000-4000-8000-000000000002', 'db03-two@example.invalid', now()),
    ('30000000-0000-4000-8000-000000000003', 'db03-reviewer@example.invalid', now());

set local app.review_actor_id = '30000000-0000-4000-8000-000000000003';
update public.account_access set status = 'approved', role = 'admin'
where user_id = '30000000-0000-4000-8000-000000000003';
set local app.review_actor_id = '30000000-0000-4000-8000-000000000003';
update public.account_access set status = 'approved'
where user_id = '30000000-0000-4000-8000-000000000001';
set local app.review_actor_id = '30000000-0000-4000-8000-000000000003';
update public.account_access set status = 'approved'
where user_id = '30000000-0000-4000-8000-000000000002';

set local db03.profile = '{
    "profileName":"Default",
    "nameData":{"firstName":"Test","lastName":"Candidate","preferredName":false},
    "addressData":{"line1":"","city":"","state":"","postalCode":"","country":""},
    "contactData":{"phoneDeviceType":"","phoneCountryCode":"","phoneNumber":"","email":"test@example.invalid"},
    "jobData":[{"id":"job1","jobTitle":"Engineer","company":"Example","location":"",
        "startDate":"2020-01","endDate":"","currentlyWorkHere":true,"description":""}],
    "educationData":[{"id":"edu1","degreeName":"","school":"Example","degree":"",
        "fieldOfStudy":"","currentlyAttending":false,"startDate":"","endDate":"","gpa":""}],
    "languageData":[], "skillsData":[],
    "resumeData":{"resumeBase64":"","fileName":"original.pdf","fileSize":4,"dateUploaded":""},
    "websiteData":{"websites":[]}, "employmentData":{"gender":"","ethnicity":""}
}';

set local db03.job = '{
    "sourceQueueId":"40000000-0000-4000-8000-000000000001",
    "company":"Google, Inc.", "role":"Engineer", "salary":"",
    "sourceUrl":"https://example.invalid/jobs/1",
    "applicationUrl":"https://apply.example.invalid/1",
    "description":"Full description",
    "submissionConfirmation":{"provider":"greenhouse","method":"success_message"}
}';

-- These test-only settings simulate the two separately verified app-api
-- arguments. Both temporary helpers execute with the current role.
set local db03.candidate = '30000000-0000-4000-8000-000000000001';
set local db03.session_id = '50000000-0000-4000-8000-000000000001';
create function pg_temp.submit(payload jsonb)
returns jsonb language sql security invoker as $$
    select public.confirm_job_submission(
        current_setting('db03.candidate')::uuid,
        current_setting('db03.session_id')::uuid,
        payload
    );
$$;

create function pg_temp.expect_failure(payload jsonb, expected_code text, expected_message text default null)
returns void language plpgsql as $$
begin
    begin
        perform pg_temp.submit(payload);
    exception when others then
        if sqlstate <> expected_code or (expected_message is not null and sqlerrm <> expected_message) then
            raise;
        end if;
        return;
    end;
    raise exception 'Expected submission failure %', expected_code;
end;
$$;

grant execute on function pg_temp.submit(jsonb), pg_temp.expect_failure(jsonb,text,text)
    to anon, authenticated, service_role;
set local role anon;
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501');
set local role service_role;
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501', 'Active account session required');
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"30000000-0000-4000-8000-000000000001","session_id":"50000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ begin assert (public.acquire_account_session() ->> 'acquired')::boolean; end $$;
set local role service_role;
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, 'P0002', 'PROFILE_NOT_FOUND');
set local role authenticated;

do $$
declare
    profile jsonb := current_setting('db03.profile')::jsonb;
    original public.candidate_profiles;
    saved public.candidate_profiles;
    bad jsonb;
    invalid_boundaries jsonb[] := array[
        jsonb_set(profile, '{profileName}', to_jsonb(U&'\FEFF'::text)),
        jsonb_set(profile, '{profileName}', to_jsonb(U&' \FEFF\0009\00A0'::text)),
        jsonb_set(profile, '{websiteData,websites}', '["https://example.123/"]')
    ];
begin
    foreach bad in array invalid_boundaries loop
        begin
            perform public.create_candidate_profile(bad);
            raise exception 'Invalid profile boundary accepted on create';
        exception when check_violation then null;
        end;
    end loop;
    begin
        perform public.create_candidate_profile(profile - 'resumeData');
        raise exception 'Incomplete profile accepted';
    exception when check_violation then null;
    end;
    begin
        perform public.create_candidate_profile(jsonb_set(profile, '{resumeData,resumeBase64}', '"Zml4dHVyZQ=="'));
        raise exception 'Non-empty original document accepted';
    exception when check_violation then null;
    end;
    original := public.create_candidate_profile(profile);
    assert original.user_id = auth.uid() and original.revision = 1;
    assert original.profile_data = profile and original.display_name = 'Default';
    foreach bad in array invalid_boundaries loop
        begin
            perform public.update_candidate_profile(1, bad);
            raise exception 'Invalid profile boundary accepted on update';
        exception when check_violation then null;
        end;
    end loop;
    begin
        perform public.create_candidate_profile(profile);
        raise exception 'Duplicate profile accepted';
    exception when unique_violation then
        assert sqlerrm = 'PROFILE_ALREADY_EXISTS';
    end;
    begin
        perform public.update_candidate_profile(1, profile || '{"jobData":[{}]}');
        raise exception 'Invalid employment accepted';
    exception when check_violation then null;
    end;
    begin
        perform public.update_candidate_profile(1, jsonb_set(profile, '{employmentData,gender}', '"x"'));
        raise exception 'Disclosure accepted';
    exception when check_violation then null;
    end;
    assert (select revision = 1 and profile_data = profile from public.candidate_profiles);
    saved := public.update_candidate_profile(1, profile || jsonb_build_object(
        'profileName', U&'\FEFFUpdated\FEFF',
        'websiteData', '{"websites":["http://192.0.2.1/","https://[2001:db8::1]/","https://xn--bcher-kva.example/"]}'::jsonb
    ));
    assert saved.id = original.id and saved.revision = 2;
    assert saved.display_name = U&'\FEFFUpdated\FEFF';
    assert saved.profile_data ->> 'profileName' = saved.display_name;
    assert saved.created_at = original.created_at and saved.updated_at > original.updated_at;
    assert saved.profile_data -> 'resumeData' = profile -> 'resumeData';
    begin
        perform public.update_candidate_profile(1, profile);
        raise exception 'Stale update succeeded';
    exception when sqlstate 'PT409' then
        assert sqlerrm = 'REVISION_CONFLICT';
    end;
    begin
        update public.candidate_profiles set profile_data = profile;
        raise exception 'Revision check bypassed';
    exception when insufficient_privilege then null;
    end;
    assert (select revision = 2 and profile_data = saved.profile_data from public.candidate_profiles);
    -- The candidate has a profile and active session, yet direct execution fails.
    perform pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501');
end;
$$;

set local role service_role;
set local "request.jwt.claims" = '{"role":"service_role"}';
set local db03.session_id = '50000000-0000-4000-8000-000000000002';
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501', 'Active account session required');
set local db03.session_id = '50000000-0000-4000-8000-000000000001';
do $$
declare
    job jsonb := current_setting('db03.job')::jsonb;
    first_result jsonb;
    replay jsonb;
begin
    assert auth.uid() is null;
    begin
        perform public.confirm_job_submission(null, null, job);
        raise exception 'Missing verified context accepted';
    exception when invalid_authorization_specification then null;
    end;
    perform pg_temp.expect_failure(job - 'salary', '22023');
    perform pg_temp.expect_failure(job || '{"salary":42}', '22023');
    perform pg_temp.expect_failure(job || '{"companyKey":"fake"}', '22023');
    perform pg_temp.expect_failure(job || '{"userId":"other"}', '22023');
    perform pg_temp.expect_failure(job || '{"sessionId":"other"}', '22023');
    perform pg_temp.expect_failure(job || '{"status":"offer"}', '22023');
    perform pg_temp.expect_failure(job || '{"company":"..."}', '23514');
    perform pg_temp.expect_failure(job || '{"applicationUrl":" "}', '23514');
    perform pg_temp.expect_failure(job || '{"sourceUrl":"file:///private"}', '23514');
    perform pg_temp.expect_failure(job || '{"description":" "}', '23514');
    perform pg_temp.expect_failure(job - 'submissionConfirmation', '22023');
    perform pg_temp.expect_failure(job || '{"submissionConfirmation":{"method":"click","provider":"x"}}', '22023');
    perform pg_temp.expect_failure(job || '{"submissionConfirmation":{"method":"success_message","provider":""}}', '22023');
    perform pg_temp.expect_failure(jsonb_set(job, '{submissionConfirmation,raw}', '"extra"'), '22023');
    first_result := pg_temp.submit(job);
    assert first_result -> 'replayed' = 'false'::jsonb;
    assert first_result -> 'application' @> job;
    assert first_result #>> '{application,status}' = 'applied';
    assert not (first_result -> 'application' ?| array['company_key', 'companyKey', 'user_id']);
    perform set_config('db03.application_id', first_result #>> '{application,id}', true);
    perform set_config('TimeZone', 'America/New_York', true);
    replay := pg_temp.submit(job);
    assert replay -> 'replayed' = 'true'::jsonb;
    assert replay -> 'application' = first_result -> 'application';
    perform pg_temp.expect_failure(job || '{"role":"Other"}', 'PT409', 'IDEMPOTENCY_CONFLICT');
    perform pg_temp.expect_failure(jsonb_set(job, '{submissionConfirmation,provider}', '"lever"'),
                                   'PT409', 'IDEMPOTENCY_CONFLICT');
    perform pg_temp.expect_failure(job || '{"sourceQueueId":"another","company":"GOOGLE LLC"}',
                                   '23505', 'DUPLICATE_COMPANY');
end;
$$;

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"30000000-0000-4000-8000-000000000001","session_id":"50000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
declare
    job jsonb := current_setting('db03.job')::jsonb;
begin
    assert (select company = 'Google, Inc.' and company_key = 'google' and salary = ''
              and status = 'applied' and revision = 1 and user_id = auth.uid()
              and url = job ->> 'sourceUrl' and application_url = job ->> 'applicationUrl'
              and description = job ->> 'description' from public.application_records);
    assert (select count(*) = 1 from public.application_records);
    assert (select count(*) = 1 from public.record_events);
    assert (select record_id = current_setting('db03.application_id') and event_type = 'submission_confirmed'
            from public.record_events);
    begin
        insert into public.application_records default values;
        raise exception 'Client inserted an Application directly';
    exception when insufficient_privilege then null;
    end;
    begin
        delete from public.record_events;
        raise exception 'Event deletion succeeded';
    exception when insufficient_privilege then null;
    end;
end;
$$;

-- All legacy statuses remain valid. Archive and soft deletion each retain
-- the original per-user company reservation.
reset role;
do $$
declare
    legacy_status text;
begin
    foreach legacy_status in array array['screen', 'interview', 'offer', 'rejected', 'archived'] loop
        update public.application_records set status = legacy_status where user_id = auth.uid();
    end loop;
    assert (select revision = 6 from public.application_records where user_id = auth.uid());
end;
$$;
set local role service_role;
do $$
declare
    job jsonb := current_setting('db03.job')::jsonb;
    receipt jsonb := pg_temp.submit(job);
begin
    assert receipt -> 'replayed' = 'true'::jsonb;
    assert receipt #>> '{application,id}' = current_setting('db03.application_id');
    assert receipt #>> '{application,status}' = 'archived';
    perform pg_temp.expect_failure(job || '{"role":"Changed"}', 'PT409', 'IDEMPOTENCY_CONFLICT');
end;
$$;
select pg_temp.expect_failure(current_setting('db03.job')::jsonb || '{"sourceQueueId":"archived"}',
                              '23505', 'DUPLICATE_COMPANY');
reset role;
update public.application_records set status = 'applied', deleted_at = now() where user_id = auth.uid();
set local role service_role;
do $$
declare
    job jsonb := current_setting('db03.job')::jsonb;
    receipt jsonb := pg_temp.submit(job);
begin
    assert receipt -> 'replayed' = 'true'::jsonb;
    assert receipt #>> '{application,id}' = current_setting('db03.application_id');
    assert receipt #>> '{application,status}' = 'applied';
    perform pg_temp.expect_failure(job || '{"role":"Changed"}', 'PT409', 'IDEMPOTENCY_CONFLICT');
end;
$$;
select pg_temp.expect_failure(current_setting('db03.job')::jsonb || '{"sourceQueueId":"deleted"}',
                              '23505', 'DUPLICATE_COMPANY');

-- A second candidate can use both the same local queue ID and the same employer.
set local role authenticated;
set local db03.candidate = '30000000-0000-4000-8000-000000000002';
set local "request.jwt.claims" = '{"sub":"30000000-0000-4000-8000-000000000002","session_id":"50000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
    assert not exists (select from public.candidate_profiles);
    assert not exists (select from public.application_records);
    assert not exists (select from public.record_events);
    perform public.create_candidate_profile(current_setting('db03.profile')::jsonb);
end;
$$;
set local role service_role;
-- Wrong candidate/session pair must fail even when a different valid JWT
-- remains in the session and both users hold active leases.
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501', 'Active account session required');
set local db03.session_id = '50000000-0000-4000-8000-000000000002';
do $$ begin assert pg_temp.submit(current_setting('db03.job')::jsonb) -> 'replayed' = 'false'::jsonb; end $$;
set local role authenticated;
do $$
begin
    assert (select count(*) = 1 and bool_and(user_id = auth.uid()) from public.application_records);
    assert (select count(*) = 1 and bool_and(user_id = auth.uid()) from public.record_events);
end;
$$;

reset role;
do $$
declare
    failed_constraint text;
begin
    begin
        insert into public.application_records (
            user_id, candidate_id, source_queue_id, company, role, description, salary,
            url, application_url, submission_confirmation
        )
        select auth.uid(), candidate_id, 'foreign', 'Other Company', role, description, salary,
               url, application_url, submission_confirmation
        from public.application_records where user_id = '30000000-0000-4000-8000-000000000001';
        raise exception 'Cross-owner relationship accepted';
    exception when foreign_key_violation then
        get stacked diagnostics failed_constraint = constraint_name;
        assert failed_constraint = 'application_candidate_owner_fk';
    end;
    begin
        update public.record_events set event_data = '{}' where user_id = auth.uid();
        raise exception 'Event edit succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
        delete from public.record_events where user_id = auth.uid();
        raise exception 'Event deletion succeeded';
    exception when insufficient_privilege then null;
    end;
end;
$$;

-- Force a genuine failure at the second insert. The database transaction
-- must discard the new Application even though the first insert succeeded.
alter table public.record_events add constraint db03_fail_event
    check (user_id <> '30000000-0000-4000-8000-000000000002') not valid;
set local role service_role;
do $$
declare
    failed_constraint text;
begin
    begin
        perform pg_temp.submit(current_setting('db03.job')::jsonb ||
            '{"sourceQueueId":"rollback","company":"Other Company"}');
        raise exception 'Event failure did not abort confirmation';
    exception when check_violation then
        get stacked diagnostics failed_constraint = constraint_name;
        assert failed_constraint = 'db03_fail_event';
    end;
end;
$$;
set local role authenticated;
do $$
begin
    assert (select count(*) = 1 from public.application_records);
    assert (select count(*) = 1 from public.record_events);
end;
$$;

set local "request.jwt.claims" = '{"sub":"30000000-0000-4000-8000-000000000003","session_id":"50000000-0000-4000-8000-000000000003","role":"authenticated"}';
do $$
begin
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
    assert (select count(*) = 2 from public.candidate_profiles
            where user_id in ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002'));
    assert not exists (select from public.application_records);
    assert not exists (select from public.record_events);
    perform pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501');
end;
$$;

set local role service_role;
set local db03.candidate = '30000000-0000-4000-8000-000000000003';
set local db03.session_id = '50000000-0000-4000-8000-000000000003';
select pg_temp.expect_failure(current_setting('db03.job')::jsonb, '42501', 'Approved candidate required');

rollback;
