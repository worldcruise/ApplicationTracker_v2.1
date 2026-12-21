
-- Remove unnecessary privileges from service_role.
-- Preserve postgres ownership and authenticated SELECT.

REVOKE ALL PRIVILEGES
ON TABLE public.account_access_audit
FROM service_role;

-- Explicitly ensure authenticated users have read-only access.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON TABLE public.account_access_audit
FROM authenticated;

GRANT SELECT
ON TABLE public.account_access_audit
TO authenticated;
