-- app-api supplies the verified JWT subject and session separately from the
-- untrusted TDD 8.8 object. The service connection represents the server.
create function public.confirm_job_submission(
    p_user_id uuid,
    p_session_id uuid,
    p_submission jsonb
)
returns jsonb
language plpgsql security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
    v_user uuid := private.require_active_candidate(p_user_id, p_session_id);
    v_candidate_id text;
    v_application public.application_records;
    v_snapshot jsonb;
    v_replayed boolean;
    v_fields constant text[] := array[
        'sourceQueueId', 'company', 'role', 'description', 'salary', 'sourceUrl', 'applicationUrl'
    ];
begin
    if private.has_string_fields(p_submission, v_fields) is not true then
        raise exception 'INVALID_JOB_SNAPSHOT' using errcode = '22023';
    end if;
    -- Reject extra properties, including client identity, status and keys.
    if p_submission - v_fields - 'submissionConfirmation' <> '{}'::jsonb
       or not private.valid_submission_confirmation(p_submission -> 'submissionConfirmation') then
        raise exception 'INVALID_SUBMISSION' using errcode = '22023';
    end if;

    select id into v_candidate_id from public.candidate_profiles where user_id = v_user;
    if not found then
        raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0002';
    end if;

    -- Let both unconditional unique indexes arbitrate concurrent inserts.
    -- No check-then-insert window and no update of the original on replay.
    insert into public.application_records (
        user_id, candidate_id, source_queue_id, company, role, description,
        salary, url, application_url, submission_confirmation
    ) values (
        v_user, v_candidate_id, p_submission ->> 'sourceQueueId', p_submission ->> 'company',
        p_submission ->> 'role', p_submission ->> 'description', p_submission ->> 'salary',
        p_submission ->> 'sourceUrl', p_submission ->> 'applicationUrl',
        p_submission -> 'submissionConfirmation'
    )
    on conflict do nothing
    returning * into v_application;

    v_replayed := not found;
    if v_replayed then
        -- At READ COMMITTED this statement sees the winning transaction.
        -- A reused source ID takes precedence over a company collision.
        select * into v_application from public.application_records
        where user_id = v_user and source_queue_id = p_submission ->> 'sourceQueueId';

        if not found then
            if exists (
                select 1 from public.application_records
                where user_id = v_user
                  and company_key = private.normalize_company_name(p_submission ->> 'company')
            ) then
                raise exception 'DUPLICATE_COMPANY' using errcode = '23505';
            end if;
            raise exception 'Submission conflict requires retry' using errcode = '40001';
        end if;
    else
        insert into public.record_events (user_id, candidate_id, record_type, record_id, event_type)
        values (v_user, v_candidate_id, 'application', v_application.id, 'submission_confirmed');
    end if;

    -- Compare every input field, including the original company spelling and
    -- evidence. Server-managed fields can change independently of a retry.
    v_snapshot := jsonb_build_object(
        'sourceQueueId', v_application.source_queue_id,
        'company', v_application.company,
        'role', v_application.role,
        'description', v_application.description,
        'salary', v_application.salary,
        'sourceUrl', v_application.url,
        'applicationUrl', v_application.application_url,
        'submissionConfirmation', v_application.submission_confirmation
    );
    if v_replayed and v_snapshot <> p_submission then
        raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'PT409';
    end if;
    return jsonb_build_object(
        'replayed', v_replayed,
        'application', v_snapshot || jsonb_build_object(
            'id', v_application.id,
            'status', v_application.status,
            'createdAt', v_application.created_at
        )
    );
end;
$$;

revoke all on function public.confirm_job_submission(uuid, uuid, jsonb)
    from public, anon, authenticated, service_role;
grant execute on function public.confirm_job_submission(uuid, uuid, jsonb) to service_role;
