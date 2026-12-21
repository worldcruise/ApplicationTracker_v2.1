
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0016: RECORD EVENTS
-- ============================================================

BEGIN;

CREATE TABLE public.record_events (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,

    candidate_id TEXT NOT NULL,

    record_type TEXT NOT NULL
        CHECK (record_type IN ('queue', 'application')),

    record_id TEXT NOT NULL,

    event_type TEXT NOT NULL
        CHECK (
            event_type IN (
                'job_created',
                'generation_started',
                'generation_completed',
                'generation_failed',
                'submission_confirmed',
                'application_status_changed',
                'record_archived',
                'record_deleted',
                'record_restored',
                'record_updated'
            )
        ),

    event_data JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (
            pg_catalog.jsonb_typeof(event_data) = 'object'
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Candidate ownership.
    CONSTRAINT record_event_candidate_fk
        FOREIGN KEY (user_id, candidate_id)
        REFERENCES public.candidate_profiles(user_id, id)
        ON DELETE RESTRICT
);

-- Indexes.

CREATE INDEX idx_record_events_user_date
ON public.record_events(user_id, created_at DESC);

CREATE INDEX idx_record_events_candidate
ON public.record_events(user_id, candidate_id, created_at DESC);

CREATE INDEX idx_record_events_record
ON public.record_events(user_id, record_type, record_id, created_at DESC);

-- Enable RLS.

ALTER TABLE public.record_events ENABLE ROW LEVEL SECURITY;

-- Normal users read their own events.

CREATE POLICY "Users read own record events"
ON public.record_events
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- Administrators read all events.

CREATE POLICY "Admins read all record events"
ON public.record_events
FOR SELECT
TO authenticated
USING (
    (SELECT private.is_admin())
);

-- Users can append events for their own records.

CREATE POLICY "Users create own record events"
ON public.record_events
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT private.is_approved_user())
    AND NOT (SELECT private.is_admin())
);

-- No UPDATE or DELETE policies.

-- Restrict permissions.

REVOKE ALL ON public.record_events
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT
ON public.record_events
TO authenticated;

COMMIT;

-- ============================================================
-- END MIGRATION 0016
-- ============================================================
