
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0020: ENFORCE SINGLE ACTIVE SESSION
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Add mandatory session checks to existing RLS policies.
-- ------------------------------------------------------------

DO $$
DECLARE
    v_table TEXT;

    v_tables TEXT[] := ARRAY[
        'profiles',
        'account_access',
        'account_access_audit',
        'candidate_profiles',
        'job_records',
        'application_records',
        'meeting_records',
        'resume_documents',
        'record_events',
        'mutation_receipts',
        'record_identity_aliases',
        'user_settings'
    ];

BEGIN

    FOREACH v_table IN ARRAY v_tables
    LOOP

        IF pg_catalog.to_regclass(
            'public.' || v_table
        ) IS NULL THEN
            RAISE EXCEPTION
                'Required table public.% does not exist',
                v_table;
        END IF;

        EXECUTE pg_catalog.format(
            'DROP POLICY IF EXISTS %I ON public.%I',
            'Require active account session',
            v_table
        );

        EXECUTE pg_catalog.format(
            'CREATE POLICY %I ON public.%I
             AS RESTRICTIVE
             FOR ALL
             TO authenticated
             USING (
                 (SELECT private.has_active_session())
             )
             WITH CHECK (
                 (SELECT private.has_active_session())
             )',
            'Require active account session',
            v_table
        );

    END LOOP;

END;
$$;


-- ------------------------------------------------------------
-- 2. Protect the submission RPC.
-- Move its existing implementation behind a guarded wrapper.
-- ------------------------------------------------------------

ALTER FUNCTION public.confirm_job_submission(
    TEXT,
    BIGINT,
    UUID,
    TIMESTAMPTZ,
    JSONB
)
RENAME TO confirm_job_submission_internal;

REVOKE ALL ON FUNCTION public.confirm_job_submission_internal(
    TEXT,
    BIGINT,
    UUID,
    TIMESTAMPTZ,
    JSONB
)
FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.confirm_job_submission(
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
BEGIN

    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required'
            USING ERRCODE = '28000';
    END IF;

    IF NOT private.has_active_session() THEN
        RAISE EXCEPTION 'Active account session required'
            USING ERRCODE = '42501';
    END IF;

    RETURN public.confirm_job_submission_internal(
        p_queue_id,
        p_expected_revision,
        p_operation_id,
        p_confirmed_at,
        p_confirmation
    );

END;
$$;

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


-- ------------------------------------------------------------
-- 3. Protect administrator management RPC.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_manage_account(
    p_target_user_id UUID,
    p_action TEXT
)
RETURNS TABLE (
    user_id UUID,
    role TEXT,
    status TEXT,
    reviewed_by UUID,
    reviewed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    -- Serialize administrative operations.
    PERFORM pg_catalog.pg_advisory_xact_lock(61422, 1);

    -- Require an active authenticated administrator session.
    IF auth.uid() IS NULL
       OR NOT private.has_active_session()
       OR NOT private.is_admin()
    THEN
        RAISE EXCEPTION
            'Active administrator session required'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT *
    FROM public.admin_manage_account_internal(
        p_target_user_id,
        p_action
    );

END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_account(UUID, TEXT)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.admin_manage_account(UUID, TEXT)
TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- END MIGRATION 0020
-- ============================================================
