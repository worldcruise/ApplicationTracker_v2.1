
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0011: RESUME DOCUMENTS
-- ============================================================

BEGIN;

-- 1. Create one editable resume document per candidate.

CREATE TABLE public.resume_documents (

    id TEXT PRIMARY KEY
        DEFAULT (pg_catalog.gen_random_uuid())::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT NOT NULL,

    cv_json_raw TEXT NOT NULL DEFAULT '',

    editor_draft JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(editor_draft) = 'object'),

    document_template JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(document_template) = 'object'),

    bindings JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(bindings) = 'object'),

    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(snapshot) = 'object'),

    version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1),

    saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    -- Candidate ownership.
    CONSTRAINT resume_candidate_owner_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    -- Only one current resume per candidate.
    CONSTRAINT resume_one_per_candidate
        UNIQUE (user_id, candidate_id)

);

-- 2. Indexes.

CREATE INDEX idx_resume_documents_user_updated
ON public.resume_documents(user_id, updated_at DESC);

-- 3. Enable RLS.

ALTER TABLE public.resume_documents
ENABLE ROW LEVEL SECURITY;

-- 4. Users read their own resumes.

CREATE POLICY "Users read own resumes"
ON public.resume_documents
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 5. Administrators can read all resumes.

CREATE POLICY "Admins read all resumes"
ON public.resume_documents
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- 6. Users create their own resumes.

CREATE POLICY "Users create own resumes"
ON public.resume_documents
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 7. Users update their own resumes.

CREATE POLICY "Users update own resumes"
ON public.resume_documents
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

-- 8. Users delete their own resumes.

CREATE POLICY "Users delete own resumes"
ON public.resume_documents
FOR DELETE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 9. Restrict table permissions.

REVOKE ALL ON public.resume_documents
FROM PUBLIC, anon, authenticated;

GRANT SELECT, DELETE
ON public.resume_documents
TO authenticated;

GRANT INSERT (
    user_id,
    candidate_id,
    cv_json_raw,
    editor_draft,
    document_template,
    bindings,
    snapshot
)
ON public.resume_documents
TO authenticated;

GRANT UPDATE (
    cv_json_raw,
    editor_draft,
    document_template,
    bindings,
    snapshot
)
ON public.resume_documents
TO authenticated;

-- 10. Automatic revision management.

CREATE OR REPLACE FUNCTION private.touch_resume_document()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    NEW.updated_at := pg_catalog.now();
    NEW.saved_at := pg_catalog.now();

    NEW.revision := OLD.revision + 1;
    NEW.version := OLD.version + 1;

    RETURN NEW;

END;
$$;

REVOKE ALL ON FUNCTION private.touch_resume_document()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS resume_document_touch
ON public.resume_documents;

CREATE TRIGGER resume_document_touch
BEFORE UPDATE ON public.resume_documents
FOR EACH ROW
EXECUTE FUNCTION private.touch_resume_document();

COMMIT;

-- ============================================================
-- END MIGRATION 0011
-- ============================================================
