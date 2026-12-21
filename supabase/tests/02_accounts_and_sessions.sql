-- Disposable Auth fixtures, no real credentials. All changes roll back.
begin;
set local plpgsql.check_asserts = on;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
    ('10000000-0000-4000-8000-000000000001', 'db03-admin@example.invalid', now(), '{}'),
    ('10000000-0000-4000-8000-000000000002', 'db03-user@example.invalid', now(),
     '{"display_name":"Candidate","role":"admin","status":"approved"}');

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';

do $$
begin
    assert (select count(*) = 1 from public.account_access), 'Self status must be readable before lease';
    assert (select role = 'user' and status = 'pending' from public.account_access);
    assert public.acquire_account_session() = '{"acquired":false,"reason":"pending"}'::jsonb;
    assert not exists (select from public.profiles);
    assert not private.has_active_session();
    begin
        update public.account_access set status = 'approved' where user_id = auth.uid();
        raise exception 'Self approval succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
        perform public.create_candidate_profile('{}');
        raise exception 'Pending user could write';
    exception when insufficient_privilege then null;
    end;
end;
$$;

reset role;
set local "request.jwt.claims" = '{}';

set local role service_role;
do $$
begin
    begin
        perform public.confirm_job_submission(
            '10000000-0000-4000-8000-000000000002',
            '20000000-0000-4000-8000-000000000001', '{}'
        );
        raise exception 'Service call accepted a pending user';
    exception when insufficient_privilege then
        assert sqlerrm = 'Approved candidate required';
    end;
end;
$$;
reset role;

-- Simulate the restricted pilot operation as the migration owner.
do $$
begin
    begin
        update auth.users set email_confirmed_at = null
        where id = '10000000-0000-4000-8000-000000000001';
        perform set_config('app.review_actor_id', '10000000-0000-4000-8000-000000000001', true);
        update public.account_access set role = 'admin', status = 'approved'
        where user_id = '10000000-0000-4000-8000-000000000001';
        raise exception 'Unverified first administrator accepted';
    exception when insufficient_privilege then
        assert sqlerrm = 'First administrator bootstrap denied';
    end;
end;
$$;
set local app.review_actor_id = '10000000-0000-4000-8000-000000000001';
update public.account_access set role = 'admin', status = 'approved'
where user_id = '10000000-0000-4000-8000-000000000001';
set local app.review_actor_id = '10000000-0000-4000-8000-000000000001';
update public.account_access set status = 'approved'
where user_id = '10000000-0000-4000-8000-000000000002';

do $$
declare
    candidate constant uuid := '10000000-0000-4000-8000-000000000002';
begin
    begin
        update public.account_access set status = 'rejected' where user_id = candidate;
        raise exception 'Old reviewer silently reused';
    exception when insufficient_privilege then
        assert sqlerrm = 'Explicit review actor required';
    end;
    begin
        perform set_config('app.review_actor_id', candidate::text, true);
        update public.account_access set status = 'rejected' where user_id = candidate;
        raise exception 'A non-administrator reviewed an account';
    exception when insufficient_privilege then
        assert sqlerrm = 'Approved administrator required';
    end;
    assert (select status = 'approved' from public.account_access where user_id = candidate);
    assert (select count(*) = 1 from public.account_access_audit where target_user_id = candidate);
    assert exists (
        select from public.account_access_audit
        where actor_user_id = '10000000-0000-4000-8000-000000000001'
          and target_user_id = '10000000-0000-4000-8000-000000000002'
          and previous_status = 'pending' and new_status = 'approved'
          and previous_role = 'user' and new_role = 'user'
    );
    begin
        delete from public.account_access_audit where target_user_id = candidate;
        raise exception 'Audit deletion succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
        update public.account_access_audit set action = 'changed' where target_user_id = candidate;
        raise exception 'Audit modification succeeded';
    exception when insufficient_privilege then null;
    end;
end;
$$;

set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
declare
    lease jsonb;
begin
    assert (select status = 'approved' from public.account_access);
    assert not exists (select from public.user_settings);
    begin
        perform public.create_candidate_profile('{}');
        raise exception 'User without an active lease could write';
    exception when insufficient_privilege then null;
    end;
    lease := public.acquire_account_session();
    assert (lease ->> 'acquired')::boolean;
    assert (lease ->> 'expires_at')::timestamptz = now() + interval '10 minutes';
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
    assert private.has_active_session();
    assert (select display_name = 'Candidate' from public.profiles);
    update public.profiles set display_name = 'Edited' where id = auth.uid();
    assert (select display_name = 'Edited' and updated_at > created_at from public.profiles);
    assert not exists (select from public.account_access_audit);
    update public.user_settings set shared_preferences = '{"studio":{}}' where user_id = auth.uid();
    assert (select revision = 2 from public.user_settings);
    begin
        perform 1 from private.account_sessions;
        raise exception 'Lease table directly readable';
    exception when insufficient_privilege then null;
    end;
end;
$$;

reset role;
update private.account_sessions set expires_at = now() + interval '1 minute' where user_id = auth.uid();
set local role authenticated;
do $$ begin assert public.heartbeat_account_session(); end $$;
reset role;
do $$
begin
    assert (select expires_at = now() + interval '10 minutes' from private.account_sessions
            where user_id = auth.uid());
end;
$$;

-- Same account, different JWT session.
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
    assert public.acquire_account_session() = '{"acquired":false,"reason":"already_in_use"}'::jsonb;
    assert not private.has_active_session();
    assert not public.heartbeat_account_session();
    assert not public.release_account_session();
    assert not exists (select from public.profiles);
end;
$$;

reset role;
update private.account_sessions set expires_at = now() - interval '1 second' where user_id = auth.uid();
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
begin
    assert not private.has_active_session();
    assert not public.heartbeat_account_session();
    assert not exists (select from public.profiles);
end;
$$;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
    assert public.release_account_session();
    assert not private.has_active_session();
    assert not public.heartbeat_account_session();
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
end;
$$;

reset role;
-- Even a privileged operation cannot use a candidate JWT to attribute a review.
do $$
begin
    begin
        update public.account_access set status = 'suspended' where user_id = auth.uid();
        raise exception 'Candidate JWT accepted as reviewer';
    exception when insufficient_privilege then
        assert sqlerrm = 'Approved administrator required';
    end;
end;
$$;
set local "request.jwt.claims" = '{}';
set local app.review_actor_id = '10000000-0000-4000-8000-000000000001';
update public.account_access set status = 'suspended'
where user_id = '10000000-0000-4000-8000-000000000002';
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
    assert not private.has_active_session();
    assert not public.heartbeat_account_session();
    assert public.acquire_account_session() ->> 'reason' = 'suspended';
    assert not exists (select from public.user_settings);
end;
$$;

set local "request.jwt.claims" = '{"sub":"10000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000003","role":"authenticated"}';
do $$
begin
    assert not exists (select from public.account_access_audit);
    assert (public.acquire_account_session() ->> 'acquired')::boolean;
    assert (select count(*) = 3 from public.account_access_audit
            where actor_user_id = auth.uid());
    begin
        update public.account_access set status = 'approved' where status = 'suspended';
        raise exception 'An authenticated admin bypassed the pilot restriction';
    exception when insufficient_privilege then null;
    end;
end;
$$;

-- The privileged path with a verified admin JWT takes the actor from Auth.
-- Even an explicitly supplied conflicting row value must be overwritten.
reset role;
do $$
declare
    candidate constant uuid := '10000000-0000-4000-8000-000000000002';
    previous_review timestamptz;
begin
    select reviewed_at into previous_review from public.account_access where user_id = candidate;
    update public.account_access set status = 'approved', reviewed_by = candidate
    where user_id = candidate;
    assert (select reviewed_by = auth.uid() and reviewed_at > previous_review
            from public.account_access where user_id = candidate);
    assert exists (
        select 1 from public.account_access_audit h join public.account_access a
            on h.target_user_id = a.user_id and h.created_at = a.reviewed_at
        where h.target_user_id = candidate and h.actor_user_id = auth.uid()
          and h.previous_status = 'suspended' and h.new_status = 'approved'
    );
end;
$$;

rollback;
