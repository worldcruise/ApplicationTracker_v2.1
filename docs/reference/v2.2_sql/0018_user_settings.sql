
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0018: USER SETTINGS
-- ============================================================

BEGIN;

-- 1. Create account-level settings.

CREATE TABLE public.user_settings (

    user_id UUID PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,

    daily_goal INTEGER NOT NULL DEFAULT 10
        CHECK (daily_goal BETWEEN 1 AND 999),

    timezone TEXT NOT NULL DEFAULT 'system',

    shared_preferences JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (
            pg_catalog.jsonb_typeof(shared_preferences) = 'object'
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    revision BIGINT NOT NULL DEFAULT 1
        CHECK (revision >= 1)
);

-- 2. Enable RLS.

ALTER TABLE public.user_settings
ENABLE ROW LEVEL SECURITY;

-- 3. Users read their own settings.

CREATE POLICY "Users read own settings"
ON public.user_settings
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 4. Administrators can inspect settings.

CREATE POLICY "Admins read all settings"
ON public.user_settings
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- 5. Users create their own settings.

CREATE POLICY "Users create own settings"
ON public.user_settings
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- 6. Users update their own settings.

CREATE POLICY "Users update own settings"
ON public.user_settings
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

-- 7. Permissions.

REVOKE ALL ON public.user_settings
FROM PUBLIC, anon, authenticated;

GRANT SELECT
ON public.user_settings
TO authenticated;

GRANT INSERT (
    user_id,
    daily_goal,
    timezone,
    shared_preferences
)
ON public.user_settings
TO authenticated;

GRANT UPDATE (
    daily_goal,
    timezone,
    shared_preferences
)
ON public.user_settings
TO authenticated;

-- 8. Automatically maintain timestamps and revisions.

CREATE OR REPLACE FUNCTION private.touch_user_settings()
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

REVOKE ALL ON FUNCTION private.touch_user_settings()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER user_settings_touch
BEFORE UPDATE ON public.user_settings
FOR EACH ROW
EXECUTE FUNCTION private.touch_user_settings();

-- 9. Create default settings for existing accounts.

INSERT INTO public.user_settings (user_id)
SELECT id
FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

-- 10. Automatically create settings for future accounts.

CREATE OR REPLACE FUNCTION private.handle_new_user_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.user_settings (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user_settings()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_settings_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION private.handle_new_user_settings();

COMMIT;

-- ============================================================
-- END MIGRATION 0018
-- ============================================================
