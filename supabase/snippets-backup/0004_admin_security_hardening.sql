
BEGIN;

-- Remove application-level write privileges.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON public.account_access_audit
FROM PUBLIC, anon, authenticated;

-- Block audit record updates and deletions.
CREATE OR REPLACE FUNCTION private.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION
        'Account audit history is immutable';
END;
$$;

REVOKE ALL
ON FUNCTION private.prevent_audit_mutation()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS prevent_account_audit_update
ON public.account_access_audit;

CREATE TRIGGER prevent_account_audit_update
BEFORE UPDATE OR DELETE
ON public.account_access_audit
FOR EACH ROW
EXECUTE FUNCTION private.prevent_audit_mutation();

COMMIT;
