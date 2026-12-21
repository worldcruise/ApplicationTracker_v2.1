
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0009: MEETING RECORDS
-- ============================================================

BEGIN;

CREATE TABLE public.meeting_records (
    id TEXT PRIMARY KEY
        DEFAULT (pg_catalog.gen_random_uuid())::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT NOT NULL,

    application_id TEXT NOT NULL,

    company_name TEXT NOT NULL DEFAULT '',
    job_title TEXT NOT NULL DEFAULT '',

    status TEXT NOT NULL
        CHECK (status IN ('screen', 'interview')),

    meeting JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(meeting) = 'object'),

    meeting_history JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (pg_catalog.jsonb_typeof(meeting_history) = 'array'),

    conversation_messages JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (pg_catalog.jsonb_typeof(conversation_messages) = 'array'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    CONSTRAINT meeting_candidate_owner_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT meeting_application_owner_fk
        FOREIGN KEY (user_id, application_id)
        REFERENCES public.job_records(user_id, id)
        ON DELETE RESTRICT
);

-- 2. Indexes.

CREATE INDEX idx_meeting_records_user
ON public.meeting_records(user_id);

CREATE INDEX idx_meeting_records_candidate
ON public.meeting_records(user_id, candidate_id);

CREATE INDEX idx_meeting_records_application
ON public.meeting_records(user_id, application_id);

CREATE INDEX idx_meeting_records_status
ON public.meeting_records(user_id, status);

CREATE INDEX idx_meeting_records_updated
ON public.meeting_records(user_id, updated_at DESC);

-- 3. Enable RLS.

ALTER TABLE public.meeting_records
ENABLE ROW LEVEL SECURITY;

-- 4. Normal users read their own meetings.

CREATE POLICY "Users read own meetings"
ON public.meeting_records
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 5. Administrators have read-only access.

CREATE POLICY "Admins read all meetings"
ON public.meeting_records
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- 6. Insert.

CREATE POLICY "Users create own meetings"
ON public.meeting_records
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 7. Update.

CREATE POLICY "Users update own meetings"
ON public.meeting_records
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

-- 8. Delete.

CREATE POLICY "Users delete own meetings"
ON public.meeting_records
FOR DELETE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 9. Restrict permissions.

REVOKE ALL ON public.meeting_records
FROM PUBLIC, anon, authenticated;

GRANT SELECT, DELETE
ON public.meeting_records
TO authenticated;

GRANT INSERT (
    id,
    user_id,
    candidate_id,
    application_id,
    company_name,
    job_title,
    status,
    meeting,
    meeting_history,
    conversation_messages
)
ON public.meeting_records
TO authenticated;

GRANT UPDATE (
    candidate_id,
    application_id,
    company_name,
    job_title,
    status,
    meeting,
    meeting_history,
    conversation_messages
)
ON public.meeting_records
TO authenticated;

-- 10. Revision and timestamp management.

CREATE OR REPLACE FUNCTION private.touch_meeting_record()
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

REVOKE ALL ON FUNCTION private.touch_meeting_record()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS meeting_record_touch
ON public.meeting_records;

CREATE TRIGGER meeting_record_touch
BEFORE UPDATE ON public.meeting_records
FOR EACH ROW
EXECUTE FUNCTION private.touch_meeting_record();

COMMIT;

-- ============================================================
-- END MIGRATION 0009
-- ============================================================
