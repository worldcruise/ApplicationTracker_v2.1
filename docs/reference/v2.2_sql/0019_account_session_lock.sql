
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0019: SINGLE ACTIVE ACCOUNT SESSION
-- ============================================================

BEGIN;

-- 1. Private session lock table.
-- Never exposed directly through the Supabase Data API.

CREATE TABLE private.account_sessions (

    user_id UUID PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,

    session_id UUID NOT NULL UNIQUE,

    acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    expires_at TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON private.account_sessions
FROM PUBLIC, anon, authenticated, service_role;


-- ============================================================
-- 2. CHECK WHETHER THE JWT OWNS THE ACTIVE SESSION
-- ============================================================

CREATE OR REPLACE FUNCTION private.has_active_session()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM private.account_sessions s
        WHERE s.user_id = (SELECT auth.uid())
          AND s.session_id =
              ((SELECT auth.jwt()) ->> 'session_id')::uuid
          AND s.expires_at > pg_catalog.now()
    );
$$;

REVOKE ALL ON FUNCTION private.has_active_session()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.has_active_session()
TO authenticated;


-- ============================================================
-- 3. ACQUIRE ACCOUNT SESSION
-- ============================================================

CREATE OR REPLACE FUNCTION public.acquire_account_session()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$

DECLARE
    v_user UUID;
    v_session UUID;
    v_role TEXT;
    v_status TEXT;
    v_acquired UUID;

BEGIN

    v_user := auth.uid();

    v_session :=
        ((auth.jwt()) ->> 'session_id')::uuid;

    IF v_user IS NULL OR v_session IS NULL THEN
        RAISE EXCEPTION 'Valid authenticated session required'
            USING ERRCODE = '28000';
    END IF;

    -- Verify account approval.
    SELECT a.role, a.status
    INTO v_role, v_status
    FROM public.account_access a
    WHERE a.user_id = v_user;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'acquired', false,
            'reason', 'account_not_found'
        );
    END IF;

    IF v_status <> 'approved' THEN
        RETURN jsonb_build_object(
            'acquired', false,
            'reason', v_status
        );
    END IF;

    IF v_role NOT IN ('user', 'admin') THEN
        RETURN jsonb_build_object(
            'acquired', false,
            'reason', 'invalid_role'
        );
    END IF;

    -- Atomic lock acquisition.
    -- Another unexpired session cannot be replaced.

    INSERT INTO private.account_sessions (
        user_id,
        session_id,
        acquired_at,
        last_seen_at,
        expires_at
    )
    VALUES (
        v_user,
        v_session,
        now(),
        now(),
        now() + interval '10 minutes'
    )

    ON CONFLICT (user_id)
    DO UPDATE SET
        session_id = EXCLUDED.session_id,

        acquired_at = CASE
            WHEN private.account_sessions.session_id =
                 EXCLUDED.session_id
            THEN private.account_sessions.acquired_at
            ELSE EXCLUDED.acquired_at
        END,

        last_seen_at = now(),

        expires_at = now() + interval '10 minutes'

    WHERE
        private.account_sessions.expires_at <= now()
        OR private.account_sessions.session_id =
           EXCLUDED.session_id

    RETURNING session_id INTO v_acquired;

    IF v_acquired IS NULL THEN
        RETURN jsonb_build_object(
            'acquired', false,
            'reason', 'already_in_use'
        );
    END IF;

    RETURN jsonb_build_object(
        'acquired', true,
        'expires_at', now() + interval '10 minutes'
    );

END;
$$;


-- ============================================================
-- 4. HEARTBEAT
-- ============================================================

CREATE OR REPLACE FUNCTION public.heartbeat_account_session()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$

DECLARE
    v_updated BOOLEAN := false;
    v_user UUID;
    v_session UUID;

BEGIN

    v_user := auth.uid();

    v_session :=
        ((auth.jwt()) ->> 'session_id')::uuid;

    IF v_user IS NULL OR v_session IS NULL THEN
        RETURN false;
    END IF;

    UPDATE private.account_sessions
    SET
        last_seen_at = now(),
        expires_at = now() + interval '10 minutes'
    WHERE user_id = v_user
      AND session_id = v_session
      AND expires_at > now()
      AND EXISTS (
          SELECT 1
          FROM public.account_access a
          WHERE a.user_id = v_user
            AND a.status = 'approved'
      );

    v_updated := FOUND;

    RETURN v_updated;

END;
$$;


-- ============================================================
-- 5. RELEASE SESSION
-- ============================================================

CREATE OR REPLACE FUNCTION public.release_account_session()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$

DECLARE
    v_user UUID;
    v_session UUID;

BEGIN

    v_user := auth.uid();

    v_session :=
        ((auth.jwt()) ->> 'session_id')::uuid;

    IF v_user IS NULL OR v_session IS NULL THEN
        RETURN false;
    END IF;

    DELETE FROM private.account_sessions
    WHERE user_id = v_user
      AND session_id = v_session;

    RETURN FOUND;

END;
$$;


-- ============================================================
-- 6. FUNCTION PERMISSIONS
-- ============================================================

REVOKE ALL ON FUNCTION public.acquire_account_session()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.heartbeat_account_session()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.release_account_session()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.acquire_account_session()
TO authenticated;

GRANT EXECUTE ON FUNCTION public.heartbeat_account_session()
TO authenticated;

GRANT EXECUTE ON FUNCTION public.release_account_session()
TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- END MIGRATION 0019
-- ============================================================
