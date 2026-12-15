
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0014: DOCUMENT ASSETS
-- ============================================================

BEGIN;

CREATE TABLE public.document_assets (

    id TEXT PRIMARY KEY
        DEFAULT pg_catalog.gen_random_uuid()::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT NOT NULL,

    job_record_id TEXT,

    application_id TEXT,

    document_type TEXT NOT NULL
        CHECK (
            document_type IN (
                'original_resume',
                'tailored_resume',
                'submitted_resume',
                'cover_letter',
                'generated_document',
                'other'
            )
        ),

    document_json JSONB NOT NULL
        CHECK (
            pg_catalog.jsonb_typeof(document_json) = 'object'
        ),

    schema_version INTEGER NOT NULL DEFAULT 1
        CHECK (schema_version >= 1),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Candidate ownership.
    CONSTRAINT document_asset_candidate_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    -- Queue ownership.
    CONSTRAINT document_asset_job_fk
        FOREIGN KEY (user_id, candidate_id, job_record_id)
        REFERENCES public.job_records(user_id, candidate_id, id)
        ON DELETE RESTRICT,

    -- Submitted application ownership.
    CONSTRAINT document_asset_application_fk
        FOREIGN KEY (user_id, candidate_id, application_id)
        REFERENCES public.application_records(
            user_id,
            candidate_id,
            id
        )
        ON DELETE RESTRICT,

    -- At least one association for job-specific documents.
    CONSTRAINT document_asset_association_check
        CHECK (
            (
                document_type = 'original_resume'
                AND job_record_id IS NULL
                AND application_id IS NULL
            )
            OR
            (
                document_type IN (
                    'tailored_resume',
                    'cover_letter',
                    'generated_document'
                )
                AND (
                    job_record_id IS NOT NULL
                    OR application_id IS NOT NULL
                )
            )
            OR
            (
                document_type = 'submitted_resume'
                AND application_id IS NOT NULL
                AND job_record_id IS NULL
            )
            OR document_type = 'other'
        )
);

-- Indexes.

CREATE INDEX idx_document_assets_user
ON public.document_assets(user_id);

CREATE INDEX idx_document_assets_candidate
ON public.document_assets(user_id, candidate_id);

CREATE INDEX idx_document_assets_job
ON public.document_assets(user_id, job_record_id)
WHERE job_record_id IS NOT NULL;

CREATE INDEX idx_document_assets_application
ON public.document_assets(user_id, application_id)
WHERE application_id IS NOT NULL;

CREATE INDEX idx_document_assets_type
ON public.document_assets(user_id, document_type);

-- Enable RLS.

ALTER TABLE public.document_assets
ENABLE ROW LEVEL SECURITY;

-- Users read their own documents.

CREATE POLICY "Users read own document assets"
ON public.document_assets
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- Administrators read all documents.

CREATE POLICY "Admins read all document assets"
ON public.document_assets
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- Users create their own documents.

CREATE POLICY "Users create own document assets"
ON public.document_assets
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- Users update their own documents.

CREATE POLICY "Users update own document assets"
ON public.document_assets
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

-- Users delete their own documents.

CREATE POLICY "Users delete own document assets"
ON public.document_assets
FOR DELETE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- Permissions.

REVOKE ALL ON public.document_assets
FROM PUBLIC, anon, authenticated;

GRANT SELECT, DELETE
ON public.document_assets
TO authenticated;

GRANT INSERT (
    user_id,
    candidate_id,
    job_record_id,
    application_id,
    document_type,
    document_json,
    schema_version
)
ON public.document_assets
TO authenticated;

GRANT UPDATE (
    document_json,
    schema_version
)
ON public.document_assets
TO authenticated;

-- Revision management.

CREATE OR REPLACE FUNCTION private.touch_document_asset()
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

REVOKE ALL ON FUNCTION private.touch_document_asset()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER document_asset_touch
BEFORE UPDATE ON public.document_assets
FOR EACH ROW
EXECUTE FUNCTION private.touch_document_asset();

COMMIT;

-- ============================================================
-- END MIGRATION 0014
-- ============================================================
