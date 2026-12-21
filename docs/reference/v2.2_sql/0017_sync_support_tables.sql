
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0017: SYNC SUPPORT TABLES
-- ============================================================

BEGIN;

-- ============================================================
-- 1. MUTATION RECEIPTS
-- ============================================================

CREATE TABLE public.mutation_receipts (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT,

    operation_id UUID NOT NULL,

    operation_type TEXT NOT NULL,

    request_hash TEXT NOT NULL
        CHECK (
            request_hash ~ '^[a-f0-9]{64}$'
        ),

    result_type TEXT NOT NULL
        CHECK (
            result_type IN (
                'candidate',
                'queue',
                'application',
                'meeting',
                'settings'
            )
        ),

    result_id TEXT,

    result_revision BIGINT
        CHECK (
            result_revision IS NULL
            OR result_revision >= 1
        ),

    result_data JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (
            pg_catalog.jsonb_typeof(result_data) = 'object'
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    expires_at TIMESTAMPTZ,

    CONSTRAINT mutation_receipt_candidate_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT mutation_receipt_operation_unique
        UNIQUE (user_id, operation_id)
);

CREATE INDEX idx_mutation_receipts_user_created
ON public.mutation_receipts(user_id, created_at DESC);

CREATE INDEX idx_mutation_receipts_expiry
ON public.mutation_receipts(expires_at)
WHERE expires_at IS NOT NULL;


-- ============================================================
-- 2. RECORD IDENTITY ALIASES
-- ============================================================

CREATE TABLE public.record_identity_aliases (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    source_namespace TEXT NOT NULL,

    -- Installation identifier or legacy import scope.
    source_scope TEXT NOT NULL DEFAULT 'legacy',

    source_key TEXT NOT NULL,

    target_type TEXT NOT NULL
        CHECK (
            target_type IN (
                'candidate',
                'queue',
                'application'
            )
        ),

    target_candidate_id TEXT,

    target_queue_id TEXT,

    target_application_id TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT alias_target_exactly_one
    CHECK (
        (
            target_type = 'candidate'
            AND target_candidate_id IS NOT NULL
            AND target_queue_id IS NULL
            AND target_application_id IS NULL
        )
        OR
        (
            target_type = 'queue'
            AND target_candidate_id IS NOT NULL
            AND target_queue_id IS NOT NULL
            AND target_application_id IS NULL
        )
        OR
        (
            target_type = 'application'
            AND target_candidate_id IS NOT NULL
            AND target_queue_id IS NULL
            AND target_application_id IS NOT NULL
        )
    ),

    -- Candidate ownership.
    CONSTRAINT alias_candidate_fk
        FOREIGN KEY (user_id, target_candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT,

    -- Queue ownership.
    CONSTRAINT alias_queue_fk
        FOREIGN KEY (
            user_id,
            target_candidate_id,
            target_queue_id
        )
        REFERENCES public.job_records(
            user_id,
            candidate_id,
            id
        )
        ON DELETE RESTRICT,

    -- Application ownership.
    CONSTRAINT alias_application_fk
        FOREIGN KEY (
            user_id,
            target_candidate_id,
            target_application_id
        )
        REFERENCES public.application_records(
            user_id,
            candidate_id,
            id
        )
        ON DELETE RESTRICT,

    -- One source identity maps to one target.
    CONSTRAINT record_alias_source_unique
        UNIQUE (
            user_id,
            source_namespace,
            source_scope,
            source_key
        )
);

CREATE INDEX idx_record_alias_target
ON public.record_identity_aliases(
    user_id,
    target_type,
    target_candidate_id
);


-- ============================================================
-- 3. ENABLE RLS
-- ============================================================

ALTER TABLE public.mutation_receipts
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.record_identity_aliases
ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- 4. MUTATION RECEIPT POLICIES
-- ============================================================

CREATE POLICY "Users read own mutation receipts"
ON public.mutation_receipts
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

CREATE POLICY "Admins read all mutation receipts"
ON public.mutation_receipts
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);


-- ============================================================
-- 5. IDENTITY ALIAS POLICIES
-- ============================================================

CREATE POLICY "Users read own identity aliases"
ON public.record_identity_aliases
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

CREATE POLICY "Admins read all identity aliases"
ON public.record_identity_aliases
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);


-- ============================================================
-- 6. RESTRICT DIRECT CLIENT WRITES
-- ============================================================

REVOKE ALL ON public.mutation_receipts
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON public.record_identity_aliases
FROM PUBLIC, anon, authenticated, service_role;

-- No direct INSERT, UPDATE or DELETE grants.
-- Future protected RPCs will write these records atomically
-- alongside their corresponding business operations.

GRANT SELECT ON public.mutation_receipts
TO authenticated;

GRANT SELECT ON public.record_identity_aliases
TO authenticated;

COMMIT;

-- ============================================================
-- END MIGRATION 0017
-- ============================================================
