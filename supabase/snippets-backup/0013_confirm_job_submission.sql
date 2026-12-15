
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0013: TRANSACTIONAL SUBMISSION CONFIRMATION
-- ============================================================

BEGIN;

-- 1. Submission identity and revision tracking.

ALTER TABLE public.application_records
ADD COLUMN IF NOT EXISTS submission_operation_id UUID;

ALTER TABLE public.application_records
ADD COLUMN IF NOT EXISTS source_queue_revision BIGINT
CHECK (source_queue_revision >= 1);

-- Prevent reuse of a submission operation ID.

CREATE UNIQUE INDEX IF NOT EXISTS
idx_application_submission_operation
ON public.application_records (
    user_id,
    submission_operation_id
)
WHERE submission_operation_id IS NOT NULL;


-- ============================================================
-- 2. SUBMISSION RPC
-- ============================================================

CREATE OR REPLACE FUNCTION public.confirm_job_submission(
    p_queue_id TEXT,
    p_expected_revision BIGINT,
    p_operation_id UUID,
    p_confirmed_at TIMESTAMPTZ,
    p_confirmation JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$

DECLARE
    v_user UUID;
    v_role TEXT;
    v_status TEXT;

    v_queue public.job_records%ROWTYPE;
    v_application public.application_records%ROWTYPE;

BEGIN

    -- 3. Authenticate the caller.

    v_user := auth.uid();

    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required'
            USING ERRCODE = '28000';
    END IF;

    -- Check current account permissions.
    -- Lock authorization state during the transaction.

    SELECT a.role, a.status
    INTO v_role, v_status
    FROM public.account_access a
    WHERE a.user_id = v_user
    FOR SHARE;

    IF NOT FOUND
       OR v_role IS DISTINCT FROM 'user'
       OR v_status IS DISTINCT FROM 'approved'
    THEN
        RAISE EXCEPTION 'Approved user account required'
            USING ERRCODE = '42501';
    END IF;


    -- 4. Validate required inputs.

    IF p_queue_id IS NULL
       OR pg_catalog.btrim(p_queue_id) = ''
       OR p_expected_revision IS NULL
       OR p_expected_revision < 1
       OR p_operation_id IS NULL
       OR p_confirmed_at IS NULL
       OR NOT pg_catalog.isfinite(p_confirmed_at)
    THEN
        RAISE EXCEPTION 'Invalid submission request'
            USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.jsonb_typeof(p_confirmation)
       IS DISTINCT FROM 'object'
    THEN
        RAISE EXCEPTION 'Submission evidence required'
            USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.octet_length(p_confirmation::text) > 4096
    THEN
        RAISE EXCEPTION 'Submission evidence too large'
            USING ERRCODE = '22023';
    END IF;

    -- Require a recognized confirmation method.

    IF COALESCE(p_confirmation ->> 'method', '')
       NOT IN (
           'provider_confirmation',
           'confirmation_page',
           'success_message'
       )
    THEN
        RAISE EXCEPTION 'Unsupported confirmation method'
            USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.jsonb_typeof(
        p_confirmation -> 'provider'
    ) IS DISTINCT FROM 'string'
       OR COALESCE(
           pg_catalog.btrim(
               p_confirmation ->> 'provider'
           ),
           ''
       ) = ''
    THEN
        RAISE EXCEPTION 'Submission provider required'
            USING ERRCODE = '22023';
    END IF;

    -- Accept only reduced confirmation metadata.

    IF (
        p_confirmation - ARRAY[
            'provider',
            'method',
            'attemptId',
            'providerApplicationId'
        ]
    ) <> '{}'::jsonb
    THEN
        RAISE EXCEPTION 'Unexpected confirmation fields'
            USING ERRCODE = '22023';
    END IF;


    -- 5. Find and lock the user's queue record.

    SELECT q.*
    INTO v_queue
    FROM public.job_records q
    WHERE q.id = p_queue_id
      AND q.user_id = v_user
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Queue record unavailable'
            USING ERRCODE = '42501';
    END IF;


    -- 6. Detect retries and duplicate submissions.

    SELECT a.*
    INTO v_application
    FROM public.application_records a
    WHERE a.user_id = v_user
      AND a.source_queue_id = p_queue_id;

    IF FOUND THEN

        -- The same operation can be retried safely.
        -- Reusing it with different inputs is not allowed.

        IF v_application.submission_operation_id
                IS DISTINCT FROM p_operation_id
           OR v_application.source_queue_revision
                IS DISTINCT FROM p_expected_revision
           OR v_application.created_at
                IS DISTINCT FROM p_confirmed_at
           OR v_application.submission_confirmation
                IS DISTINCT FROM p_confirmation
        THEN
            RAISE EXCEPTION
                'Queue already submitted; reconciliation required'
                USING ERRCODE = '23505';
        END IF;

        RETURN pg_catalog.jsonb_build_object(
            'applicationId', v_application.id,
            'queueId', v_queue.id,
            'replayed', true
        );

    END IF;

    -- Prevent reuse of the operation ID for another job.

    IF EXISTS (
        SELECT 1
        FROM public.application_records a
        WHERE a.user_id = v_user
          AND a.submission_operation_id = p_operation_id
    )
    THEN
        RAISE EXCEPTION 'Submission operation already used'
            USING ERRCODE = '23505';
    END IF;


    -- 7. Validate queue lifecycle.

    IF v_queue.type <> 'queue'
       OR v_queue.status <> 'Ready'
    THEN
        RAISE EXCEPTION 'Job must be Ready before submission';
    END IF;

    -- Prevent stale cross-browser updates.

    IF v_queue.revision <> p_expected_revision THEN
        RAISE EXCEPTION 'Queue revision conflict'
            USING ERRCODE = '40001';
    END IF;


    -- 8. Create the submitted application.

    INSERT INTO public.application_records (

        user_id,
        candidate_id,
        source_queue_id,

        company,
        role,
        description,
        salary,
        url,

        status,

        resume,
        cover_letter_raw,
        cover_letter_enabled,

        notes,
        conversation_url,

        submission_confirmation,
        submission_operation_id,
        source_queue_revision,

        extra_data,
        created_at

    )
    VALUES (

        v_user,
        v_queue.candidate_id,
        v_queue.id,

        v_queue.company,
        v_queue.role,
        v_queue.description,
        v_queue.salary,
        v_queue.url,

        'applied',

        v_queue.resume,
        v_queue.cover_letter_raw,
        v_queue.cover_letter_enabled,

        v_queue.notes,
        v_queue.conversation_url,

        p_confirmation,
        p_operation_id,
        v_queue.revision,

        pg_catalog.jsonb_build_object(
            'documentEvidence',
            'prepared_content_not_verified'
        ),

        p_confirmed_at

    )
    RETURNING * INTO v_application;


    -- 9. Retire the original queue record.
    -- Existing trigger increments revision.

    UPDATE public.job_records
    SET status = 'Applied'
    WHERE id = v_queue.id
      AND user_id = v_user;


    -- 10. Return the result.

    RETURN pg_catalog.jsonb_build_object(
        'applicationId', v_application.id,
        'queueId', v_queue.id,
        'replayed', false
    );

END;
$$;


-- ============================================================
-- 11. FUNCTION SECURITY
-- ============================================================

REVOKE ALL ON FUNCTION public.confirm_job_submission(
    TEXT,
    BIGINT,
    UUID,
    TIMESTAMPTZ,
    JSONB
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.confirm_job_submission(
    TEXT,
    BIGINT,
    UUID,
    TIMESTAMPTZ,
    JSONB
)
TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- END MIGRATION 0013
-- ============================================================
