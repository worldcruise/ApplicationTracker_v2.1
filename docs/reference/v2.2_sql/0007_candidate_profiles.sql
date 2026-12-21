
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0007: CANDIDATE PROFILES
-- ============================================================

BEGIN;

-- 1. Create candidate profiles.

CREATE TABLE IF NOT EXISTS public.candidate_profiles (
    id TEXT PRIMARY KEY
        DEFAULT pg_catalog.gen_random_uuid()::text,

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    display_name TEXT NOT NULL,

    profile_data JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (pg_catalog.jsonb_typeof(profile_data) = 'object'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    -- Required for ownership-safe composite foreign keys.
    CONSTRAINT candidate_profiles_owner_id_unique
        UNIQUE (user_id, id)
);

-- 2. Indexes.

CREATE INDEX IF NOT EXISTS idx_candidate_profiles_user
ON public.candidate_profiles(user_id);

CREATE INDEX IF NOT EXISTS idx_candidate_profiles_updated
ON public.candidate_profiles(user_id, updated_at DESC);

-- 3. Enable RLS.

ALTER TABLE public.candidate_profiles
ENABLE ROW LEVEL SECURITY;

-- 4. Normal users can read their own candidate profiles.
-- Administrators have a separate read-only policy.

DROP POLICY IF EXISTS "Users read own candidates"
ON public.candidate_profiles;

CREATE POLICY "Users read own candidates"
ON public.candidate_profiles
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 5. Administrators can inspect all candidate profiles.

DROP POLICY IF EXISTS "Admins read all candidates"
ON public.candidate_profiles;

CREATE POLICY "Admins read all candidates"
ON public.candidate_profiles
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- 6. Normal users can create their own candidates.

DROP POLICY IF EXISTS "Users create own candidates"
ON public.candidate_profiles;

CREATE POLICY "Users create own candidates"
ON public.candidate_profiles
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 7. Normal users can update their own candidates.

DROP POLICY IF EXISTS "Users update own candidates"
ON public.candidate_profiles;

CREATE POLICY "Users update own candidates"
ON public.candidate_profiles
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

-- 8. Normal users can delete their own candidates.

DROP POLICY IF EXISTS "Users delete own candidates"
ON public.candidate_profiles;

CREATE POLICY "Users delete own candidates"
ON public.candidate_profiles
FOR DELETE
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 9. Restrict table permissions.

REVOKE ALL ON public.candidate_profiles
FROM PUBLIC, anon, authenticated;

GRANT SELECT, DELETE
ON public.candidate_profiles
TO authenticated;

GRANT INSERT (
    user_id,
    display_name,
    profile_data
)
ON public.candidate_profiles
TO authenticated;

GRANT UPDATE (
    display_name,
    profile_data
)
ON public.candidate_profiles
TO authenticated;

-- 10. Automatically maintain revision and timestamp.

CREATE OR REPLACE FUNCTION private.touch_candidate_profile()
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

REVOKE ALL ON FUNCTION private.touch_candidate_profile()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS candidate_profile_touch
ON public.candidate_profiles;

CREATE TRIGGER candidate_profile_touch
BEFORE UPDATE ON public.candidate_profiles
FOR EACH ROW
EXECUTE FUNCTION private.touch_candidate_profile();

COMMIT;

-- ============================================================
-- END MIGRATION 0007
-- ============================================================
