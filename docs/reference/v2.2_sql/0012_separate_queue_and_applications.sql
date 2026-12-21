
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0012: SEPARATE QUEUE AND APPLICATIONS
-- ============================================================

BEGIN;

-- 1. Ensure no records appeared since the inventory check.

LOCK TABLE public.job_records,
           public.meeting_records
IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.job_records)
       OR EXISTS (SELECT 1 FROM public.meeting_records)
    THEN
        RAISE EXCEPTION
            'Existing records detected. Migration stopped.';
    END IF;
END;
$$;


-- ============================================================
-- 2. RESTRICT JOB_RECORDS TO QUEUE RECORDS
-- ============================================================

ALTER TABLE public.job_records
ALTER COLUMN type SET DEFAULT 'queue';

ALTER TABLE public.job_records
ALTER COLUMN candidate_id SET NOT NULL;

ALTER TABLE public.job_records
ADD CONSTRAINT job_records_queue_only
CHECK (type = 'queue');

ALTER TABLE public.job_records
ADD CONSTRAINT job_records_queue_status_check
CHECK (
    status IN (
        'Queued',
        'Generating',
        'Ready',
        'Failed',
        'Applied'
    )
);

-- Composite key for ownership-safe application linkage.

ALTER TABLE public.job_records
ADD CONSTRAINT job_records_owner_candidate_id_unique
UNIQUE (user_id, candidate_id, id);


-- ============================================================
-- 3. PREVENT DIRECT SUBMISSION STATUS CHANGES
-- ============================================================

ALTER POLICY "Users create own job records"
ON public.job_records
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND status <> 'Applied'
);

ALTER POLICY "Users update own job records"
ON public.job_records
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND status <> 'Applied'
)
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND status <> 'Applied'
);

ALTER POLICY "Users delete own job records"
ON public.job_records
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND status <> 'Applied'
);

REVOKE UPDATE (type)
ON public.job_records
FROM authenticated;


-- ============================================================
-- 4. CREATE SUBMITTED APPLICATION TABLE
-- ============================================================

CREATE TABLE public.application_records (

    id TEXT PRIMARY KEY
        DEFAULT pg_catalog.gen_random_uuid()::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT NOT NULL,

    -- NULL when the application originated outside the queue.
    source_queue_id TEXT,

    company TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    salary TEXT NOT NULL DEFAULT '',
    url TEXT,

    status TEXT NOT NULL DEFAULT 'applied'
        CHECK (
            status IN (
                'applied',
                'screen',
                'interview',
                'offer',
                'rejected',
                'archived'
            )
        ),

    -- Frozen document content.
    resume JSONB,

    cover_letter_raw TEXT NOT NULL DEFAULT '',
    cover_letter_enabled BOOLEAN NOT NULL DEFAULT false,

    notes TEXT NOT NULL DEFAULT '',
    conversation_url TEXT NOT NULL DEFAULT '',

    -- Reduced submission evidence.
    -- NULL is reserved for legacy records without evidence.
    submission_confirmation JSONB
        CHECK (
            pg_catalog.jsonb_typeof(
                submission_confirmation
            ) = 'object'
            AND submission_confirmation <> '{}'::jsonb
        ),

    extra_data JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (
            pg_catalog.jsonb_typeof(extra_data) = 'object'
        ),

    -- Preserve existing createdAt = submission date semantics.
    created_at TIMESTAMPTZ NOT NULL,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    deleted_at TIMESTAMPTZ,

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    -- Candidate must belong to the same account.
    CONSTRAINT application_candidate_owner_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    -- Source queue must belong to the same account and candidate.
    CONSTRAINT application_source_queue_fk
        FOREIGN KEY (
            user_id,
            candidate_id,
            source_queue_id
        )
        REFERENCES public.job_records(
            user_id,
            candidate_id,
            id
        )
        ON DELETE RESTRICT,

    -- One submitted application per source queue record.
    CONSTRAINT application_unique_source_queue
        UNIQUE (user_id, source_queue_id),

    -- Required for meeting relationships.
    CONSTRAINT application_owner_candidate_id_unique
        UNIQUE (user_id, candidate_id, id)
);


-- ============================================================
-- 5. APPLICATION INDEXES
-- ============================================================

CREATE INDEX idx_applications_candidate_date
ON public.application_records(
    user_id,
    candidate_id,
    created_at DESC
);

CREATE INDEX idx_applications_status
ON public.application_records(
    user_id,
    status,
    created_at DESC
);

CREATE INDEX idx_applications_updated
ON public.application_records(
    user_id,
    updated_at DESC,
    id
);


-- ============================================================
-- 6. APPLICATION ROW LEVEL SECURITY
-- ============================================================

ALTER TABLE public.application_records
ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own applications"
ON public.application_records
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

CREATE POLICY "Admins read all applications"
ON public.application_records
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

CREATE POLICY "Users update own applications"
ON public.application_records
FOR UPDATE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND deleted_at IS NULL
)
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
    AND deleted_at IS NULL
);


-- ============================================================
-- 7. APPLICATION PERMISSIONS
-- ============================================================

REVOKE ALL ON public.application_records
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT
ON public.application_records
TO authenticated;

-- Only ordinary application details are directly editable.
-- Identity, submission evidence and submitted documents
-- cannot be changed through ordinary API requests.

GRANT UPDATE (
    company,
    role,
    description,
    salary,
    url,
    status,
    notes,
    conversation_url
)
ON public.application_records
TO authenticated;

-- No direct INSERT or DELETE permissions.
-- Creation and deletion will use controlled RPC functions.


-- ============================================================
-- 8. REVISION AND TIMESTAMP MANAGEMENT
-- ============================================================

CREATE TRIGGER application_record_touch
BEFORE UPDATE ON public.application_records
FOR EACH ROW
EXECUTE FUNCTION private.touch_job_record();


-- ============================================================
-- 9. CORRECT MEETING RELATIONSHIPS
-- ============================================================

-- Remove the previous relationship to unified job_records.

ALTER TABLE public.meeting_records
DROP CONSTRAINT meeting_application_candidate_fk;

ALTER TABLE public.meeting_records
DROP CONSTRAINT meeting_application_type_check;

ALTER TABLE public.meeting_records
DROP COLUMN application_type;

-- Meetings now reference submitted applications only.

ALTER TABLE public.meeting_records
ADD CONSTRAINT meeting_submitted_application_fk
FOREIGN KEY (
    user_id,
    candidate_id,
    application_id
)
REFERENCES public.application_records(
    user_id,
    candidate_id,
    id
)
ON DELETE RESTRICT;

-- Remove the obsolete composite constraint.

ALTER TABLE public.job_records
DROP CONSTRAINT job_records_candidate_application_unique;

COMMIT;

-- ============================================================
-- END MIGRATION 0012
-- ============================================================
