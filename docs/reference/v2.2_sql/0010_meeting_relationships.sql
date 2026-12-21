
-- ============================================================
-- APPLICATION TRACKER
-- MIGRATION 0010: MEETING RELATIONSHIP HARDENING
-- ============================================================

BEGIN;

-- 1. Ensure job records have a composite unique key
-- identifying account, candidate, record and record type.

ALTER TABLE public.job_records
ADD CONSTRAINT job_records_candidate_application_unique
UNIQUE (user_id, candidate_id, id, type);

-- 2. Identify the meeting's required application type.

ALTER TABLE public.meeting_records
ADD COLUMN application_type TEXT NOT NULL
DEFAULT 'applications';

ALTER TABLE public.meeting_records
ADD CONSTRAINT meeting_application_type_check
CHECK (application_type = 'applications');

-- 3. Remove the weaker account-only application FK.

ALTER TABLE public.meeting_records
DROP CONSTRAINT meeting_application_owner_fk;

-- 4. Require the application to belong to the
-- same account AND candidate AND have type applications.

ALTER TABLE public.meeting_records
ADD CONSTRAINT meeting_application_candidate_fk
FOREIGN KEY (
    user_id,
    candidate_id,
    application_id,
    application_type
)
REFERENCES public.job_records (
    user_id,
    candidate_id,
    id,
    type
)
ON DELETE RESTRICT;

-- 5. Index the new relationship.

CREATE INDEX idx_meeting_application_candidate
ON public.meeting_records (
    user_id,
    candidate_id,
    application_id
);

COMMIT;

-- ============================================================
-- END MIGRATION 0010
-- ============================================================
