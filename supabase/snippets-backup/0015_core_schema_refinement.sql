
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0015: CORE SCHEMA REFINEMENT
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Remove local-only document fields from job queue.
-- ------------------------------------------------------------

ALTER TABLE public.job_records
    DROP COLUMN IF EXISTS description,
    DROP COLUMN IF EXISTS resume,
    DROP COLUMN IF EXISTS cover_letter_raw,
    DROP COLUMN IF EXISTS cover_letter_enabled;

-- ------------------------------------------------------------
-- 2. Add queue synchronization fields.
-- ------------------------------------------------------------

ALTER TABLE public.job_records
    ADD COLUMN IF NOT EXISTS input_revision BIGINT
        NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.job_records
    ADD CONSTRAINT job_records_input_revision_check
    CHECK (input_revision >= 1);

CREATE INDEX IF NOT EXISTS idx_job_records_deleted
ON public.job_records(user_id, deleted_at);

-- ------------------------------------------------------------
-- 3. Remove local-only document fields from applications.
-- ------------------------------------------------------------

ALTER TABLE public.application_records
    DROP COLUMN IF EXISTS description,
    DROP COLUMN IF EXISTS resume,
    DROP COLUMN IF EXISTS cover_letter_raw,
    DROP COLUMN IF EXISTS cover_letter_enabled;

-- Preserve extra_data for lightweight application metadata.

-- ------------------------------------------------------------
-- 4. Add application input revision provenance.
-- ------------------------------------------------------------

ALTER TABLE public.application_records
    ADD COLUMN IF NOT EXISTS source_input_revision BIGINT
        CHECK (source_input_revision >= 1);

CREATE INDEX IF NOT EXISTS idx_applications_deleted
ON public.application_records(user_id, deleted_at);

-- ------------------------------------------------------------
-- 5. Queue revision trigger.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.touch_job_record()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    NEW.updated_at := pg_catalog.now();
    NEW.revision := OLD.revision + 1;

    -- Increment input revision when job identity or
    -- application preparation inputs change.
    IF ROW(
        NEW.candidate_id,
        NEW.company,
        NEW.role,
        NEW.salary,
        NEW.url,
        NEW.extra_data
    ) IS DISTINCT FROM ROW(
        OLD.candidate_id,
        OLD.company,
        OLD.role,
        OLD.salary,
        OLD.url,
        OLD.extra_data
    )
    THEN
        NEW.input_revision := OLD.input_revision + 1;
    ELSE
        NEW.input_revision := OLD.input_revision;
    END IF;

    RETURN NEW;

END;
$$;

-- ------------------------------------------------------------
-- 6. Separate application revision trigger.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.touch_application_record()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    NEW.updated_at := pg_catalog.now();
    NEW.revision := OLD.revision + 1;

    RETURN NEW;

END;
$$;

REVOKE ALL
ON FUNCTION private.touch_application_record()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS application_record_touch
ON public.application_records;

CREATE TRIGGER application_record_touch
BEFORE UPDATE ON public.application_records
FOR EACH ROW
EXECUTE FUNCTION private.touch_application_record();

-- ------------------------------------------------------------
-- 7. Update the submission RPC.
-- ------------------------------------------------------------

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

    -- Authenticate.
    v_user := auth.uid();

    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required'
            USING ERRCODE = '28000';
    END IF;

    -- Lock account authorization state.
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

    -- Validate input.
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
       OR pg_catalog.octet_length(p_confirmation::text) > 4096
    THEN
        RAISE EXCEPTION 'Invalid submission evidence'
            USING ERRCODE = '22023';
    END IF;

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

    IF COALESCE(
        pg_catalog.btrim(p_confirmation ->> 'provider'),
        ''
    ) = ''
    THEN
        RAISE EXCEPTION 'Submission provider required'
            USING ERRCODE = '22023';
    END IF;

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

    -- Lock queue record.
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

    -- Check duplicate submission.
    SELECT a.*
    INTO v_application
    FROM public.application_records a
    WHERE a.user_id = v_user
      AND a.source_queue_id = p_queue_id;

    IF FOUND THEN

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

    -- Prevent operation ID reuse.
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

    -- Validate queue.
    IF v_queue.type <> 'queue'
       OR v_queue.status <> 'Ready'
       OR v_queue.deleted_at IS NOT NULL
    THEN
        RAISE EXCEPTION 'Job must be an active Ready queue record';
    END IF;

    IF v_queue.revision <> p_expected_revision THEN
        RAISE EXCEPTION 'Queue revision conflict'
            USING ERRCODE = '40001';
    END IF;

    -- Create lightweight application record.
    INSERT INTO public.application_records (
        user_id,
        candidate_id,
        source_queue_id,
        company,
        role,
        salary,
        url,
        status,
        notes,
        conversation_url,
        submission_confirmation,
        submission_operation_id,
        source_queue_revision,
        source_input_revision,
        extra_data,
        created_at
    )
    VALUES (
        v_user,
        v_queue.candidate_id,
        v_queue.id,
        v_queue.company,
        v_queue.role,
        v_queue.salary,
        v_queue.url,
        'applied',
        v_queue.notes,
        v_queue.conversation_url,
        p_confirmation,
        p_operation_id,
        v_queue.revision,
        v_queue.input_revision,
        pg_catalog.jsonb_build_object(
            'source', 'queue'
        ),
        p_confirmed_at
    )
    RETURNING * INTO v_application;

    -- Retire original queue record.
    UPDATE public.job_records
    SET status = 'Applied'
    WHERE id = v_queue.id
      AND user_id = v_user;

    RETURN pg_catalog.jsonb_build_object(
        'applicationId', v_application.id,
        'queueId', v_queue.id,
        'replayed', false
    );

END;
$$;

-- Restore intended RPC execution permissions.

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
-- END MIGRATION 0015
-- ============================================================
