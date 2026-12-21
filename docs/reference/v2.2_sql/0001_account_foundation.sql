
-- =====================================================
-- APPLICATION TRACKER
-- MIGRATION 0001: ACCOUNT FOUNDATION
-- =====================================================

BEGIN;

-- 1. Create a private schema for authorization helpers.
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

-- 2. Profiles table.
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,

    email TEXT NOT NULL,
    display_name TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Account authorization table.
CREATE TABLE public.account_access (
    user_id UUID PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,

    role TEXT NOT NULL DEFAULT 'user'
        CHECK (role IN ('user', 'admin')),

    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'approved',
                'rejected',
                'suspended'
            )
        ),

    reviewed_by UUID
        REFERENCES auth.users(id) ON DELETE SET NULL,

    reviewed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Enable RLS.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_access ENABLE ROW LEVEL SECURITY;

-- 5. Authorization helper functions.
CREATE OR REPLACE FUNCTION private.is_approved_user()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.account_access a
        WHERE a.user_id = (SELECT auth.uid())
          AND a.status = 'approved'
    );
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.account_access a
        WHERE a.user_id = (SELECT auth.uid())
          AND a.role = 'admin'
          AND a.status = 'approved'
    );
$$;

REVOKE ALL ON FUNCTION private.is_approved_user()
FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION private.is_admin()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.is_approved_user()
TO authenticated;

GRANT EXECUTE ON FUNCTION private.is_admin()
TO authenticated;

-- 6. Profile read policies.
CREATE POLICY "Users read own profile"
ON public.profiles
FOR SELECT
TO authenticated
USING (id = (SELECT auth.uid()));

CREATE POLICY "Admins read all profiles"
ON public.profiles
FOR SELECT
TO authenticated
USING ((SELECT private.is_admin()));

-- 7. Profile update policy.
CREATE POLICY "Users update own profile"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
    id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
)
WITH CHECK (
    id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
);

-- 8. Account access read policies.
CREATE POLICY "Users read own access"
ON public.account_access
FOR SELECT
TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Admins read all account access"
ON public.account_access
FOR SELECT
TO authenticated
USING ((SELECT private.is_admin()));

-- 9. Grant only necessary table privileges.
REVOKE ALL ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.account_access FROM anon, authenticated;

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name) ON public.profiles TO authenticated;

GRANT SELECT ON public.account_access TO authenticated;

-- 10. Registration trigger.
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (
        id,
        email,
        display_name
    )
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NEW.raw_user_meta_data ->> 'display_name',
            ''
        )
    );

    INSERT INTO public.account_access (
        user_id,
        role,
        status
    )
    VALUES (
        NEW.id,
        'user',
        'pending'
    );

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION private.handle_new_user();

COMMIT;
