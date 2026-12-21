
BEGIN;

-- 1. Move the existing implementation to an internal name.
ALTER FUNCTION public.admin_manage_account(UUID, TEXT)
RENAME TO admin_manage_account_internal;

-- 2. Remove direct application access to the internal function.
REVOKE ALL ON FUNCTION
    public.admin_manage_account_internal(UUID, TEXT)
FROM PUBLIC, anon, authenticated, service_role;

-- 3. Create the new protected entry point.
CREATE FUNCTION public.admin_manage_account(
    p_target_user_id UUID,
    p_action TEXT
)
RETURNS TABLE (
    user_id UUID,
    role TEXT,
    status TEXT,
    reviewed_by UUID,
    reviewed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN

    -- Serialize administrator operations.
    PERFORM pg_catalog.pg_advisory_xact_lock(61422, 1);

    -- Recheck administrator status AFTER acquiring the lock.
    IF auth.uid() IS NULL OR NOT private.is_admin() THEN
        RAISE EXCEPTION 'Administrator permission required'
            USING ERRCODE = '42501';
    END IF;

    -- Delegate to the existing implementation.
    -- Its advisory transaction lock is reentrant.
    RETURN QUERY
    SELECT *
    FROM public.admin_manage_account_internal(
        p_target_user_id,
        p_action
    );

END;
$$;

-- 4. Restrict the new entry point.
REVOKE ALL ON FUNCTION
    public.admin_manage_account(UUID, TEXT)
FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION
    public.admin_manage_account(UUID, TEXT)
TO authenticated;

COMMIT;
