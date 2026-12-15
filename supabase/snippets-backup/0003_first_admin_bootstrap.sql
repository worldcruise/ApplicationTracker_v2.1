
BEGIN;

DO $$
DECLARE
    -- Replace the example address with the verified account to promote.
    v_email TEXT := 'first-admin@example.com';
    v_user_id UUID;
    v_confirmed_at TIMESTAMPTZ;
BEGIN

    -- Find the registered account.
    SELECT id, email_confirmed_at
    INTO v_user_id, v_confirmed_at
    FROM auth.users
    WHERE lower(email) = lower(v_email);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'User account not found';
    END IF;

    -- Require verified email.
    IF v_confirmed_at IS NULL THEN
        RAISE EXCEPTION 'Email must be confirmed first';
    END IF;

    -- Promote the initial administrator.
    UPDATE public.account_access
    SET
        role = 'admin',
        status = 'approved',
        reviewed_by = v_user_id,
        reviewed_at = now()
    WHERE user_id = v_user_id
      AND role = 'user'
      AND status = 'pending';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Account is not in the expected initial state';
    END IF;

    -- Record initial administrator bootstrap.
    INSERT INTO public.account_access_audit (
        actor_user_id,
        target_user_id,
        action,
        previous_role,
        new_role,
        previous_status,
        new_status
    )
    VALUES (
        v_user_id,
        v_user_id,
        'promote',
        'user',
        'admin',
        'pending',
        'approved'
    );

END $$;

COMMIT;
