
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0008: JOB RECORDS
-- ============================================================

BEGIN;

-- 1. Create unified Job Queue / Application table.

CREATE TABLE public.job_records (
    id TEXT PRIMARY KEY
        DEFAULT (pg_catalog.gen_random_uuid())::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT,

    type TEXT NOT NULL
        CHECK (type IN ('queue', 'applications')),

    company TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    salary TEXT NOT NULL DEFAULT '',
    url TEXT,

    status TEXT NOT NULL DEFAULT 'Queued',

    resume JSONB,

    cover_letter_raw TEXT NOT NULL DEFAULT '',
    cover_letter_enabled BOOLEAN NOT NULL DEFAULT false,

    notes TEXT NOT NULL DEFAULT '',
    conversation_url TEXT NOT NULL DEFAULT '',

    extra_data JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(extra_data) = 'object'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    -- Enforce candidate ownership.
    CONSTRAINT job_records_candidate_owner_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    -- Required for future ownership-safe relationships.
    CONSTRAINT job_records_owner_id_unique
        UNIQUE (user_id, id)
);

-- 2. Indexes for common application queries.

CREATE INDEX idx_job_records_user
ON public.job_records(user_id);

CREATE INDEX idx_job_records_candidate
ON public.job_records(user_id, candidate_id);

CREATE INDEX idx_job_records_type_status
ON public.job_records(user_id, type, status);

CREATE INDEX idx_job_records_updated
ON public.job_records(user_id, updated_at DESC);

-- 3. Enable RLS.

ALTER TABLE public.job_records
ENABLE ROW LEVEL SECURITY;

-- 4. Normal users read their own records.

CREATE POLICY "Users read own job records"
ON public.job_records
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 5. Administrators can inspect all job records.
-- No administrator write policies will be created.

CREATE POLICY "Admins read all job records"
ON public.job_records
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- 6. Normal users insert their own records.

CREATE POLICY "Users create own job records"
ON public.job_records
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 7. Normal users update their own records.

CREATE POLICY "Users update own job records"
ON public.job_records
FOR UPDATE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
)
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 8. Normal users delete their own records.

CREATE POLICY "Users delete own job records"
ON public.job_records
FOR DELETE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 9. Restrict direct database privileges.

REVOKE ALL ON public.job_records
FROM PUBLIC, anon, authenticated;

GRANT SELECT, DELETE
ON public.job_records
TO authenticated;

GRANT INSERT (
    id,
    user_id,
    candidate_id,
    type,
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
    extra_data
)
ON public.job_records
TO authenticated;

GRANT UPDATE (
    candidate_id,
    type,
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
    extra_data
)
ON public.job_records
TO authenticated;

-- 10. Automatic timestamp and revision management.

CREATE OR REPLACE FUNCTION private.touch_job_record()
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

REVOKE ALL ON FUNCTION private.touch_job_record()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS job_record_touch
ON public.job_records;

CREATE TRIGGER job_record_touch
BEFORE UPDATE ON public.job_records
FOR EACH ROW
EXECUTE FUNCTION private.touch_job_record();

COMMIT;

-- ============================================================
-- END MIGRATION 0008
-- ============================================================
