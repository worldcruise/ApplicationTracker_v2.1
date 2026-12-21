# DB-03 · Migration dependency report

**Target** — A fresh v3 Supabase PostgreSQL database, pending Solution Architect review. The v2.2 SQL provides reference definitions. The seven versioned migrations form the complete initialization sequence. Supabase CLI controls migration transaction boundaries.

## Environment prerequisites

- Supabase provides `auth.users` with `id`, `email`, `email_confirmed_at` and `raw_user_meta_data`, the `auth.uid()` and `auth.jwt()` helpers, and the `anon`, `authenticated` and `service_role` roles. Session RPCs expect a UUID `session_id` claim.
- The migration owner needs permission to read Auth users, install registration triggers on `auth.users`, create application objects, and manage their grants. The owner of the protected functions must retain access to those objects.
- The normalizer uses UTF-8, PostgreSQL NFKC normalization and the ICU root collation `pg_catalog."und-x-icu"`. The stored key uses bytewise `"C"` comparisons. Local verification used PostgreSQL 17.12.
- The application tables and functions must be new. Existing Auth identities, if present, receive pending access, a profile and default settings. The migrations perform no legacy data import.

## Execution order

| Version and file | Requires | Installs |
|---|---|---|
| [20261221000100 · Account foundation](../../supabase/migrations/20261221000100_account_foundation.sql) | Supabase Auth and database roles | Private schema, identity profiles, account access, registration and authorization helpers |
| [20261221000200 · Account sessions](../../supabase/migrations/20261221000200_account_sessions.sql) | 00100 | Private lease, acquire/heartbeat/release, active candidate check, identity policies and grants |
| [20261221000300 · Account audit](../../supabase/migrations/20261221000300_account_audit.sql) | 00100, 00200 | Audit table, immutable history, account-change trigger and lease invalidation |
| [20261221000400 · Company normalizer](../../supabase/migrations/20261221000400_company_normalizer.sql) | 00100 and Unicode prerequisites | Immutable normalization function |
| [20261221000500 · Candidate profiles](../../supabase/migrations/20261221000500_candidate_profiles.sql) | 00100, 00200 | Profile and settings tables, validation, shared revision trigger, registration defaults, create and update functions |
| [20261221000600 · Application records](../../supabase/migrations/20261221000600_application_records.sql) | 00100, 00200, 00400, 00500 | Snapshot and event tables, evidence validation, ownership keys, generated company key, uniqueness, history protection and read policies |
| [20261221000700 · Submission confirmation](../../supabase/migrations/20261221000700_confirm_job_submission.sql) | 00200, 00500, 00600 | Service-only confirmation function accepting verified candidate and lease IDs separately from the submission |

All eight tables enable RLS and revoke default API privileges in their creation transactions. The account audit must be installed before the first approval. A fresh database needs no company-key backfill or duplicate cleanup. A future change to the normalizer will require checking collisions and recomputing stored keys.

## Runtime dependencies

The [confirmation route](../../supabase/functions/app-api/routes/applications.ts) uses the Edge Function environment's `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. It verifies the candidate bearer token with Auth before sending the verified subject, session UUID and original submission to the service-only RPC. The service key stays in the server environment. PostgreSQL checks the approved user role and matching active lease under shared locks. The profile functions still obtain their user and session from the authenticated request.

## CLI failure and recovery

DB-03B used Supabase CLI 3.7.0 against disposable PostgreSQL 17.12 on loopback. A fresh run installed all seven versions in order. Repeating `migration up` skipped recorded versions. In a separate database a deliberate history-insert error on 00200 returned exit 1. The 00100 schema and history survived. The 00200 lease table, acquisition function and history entry were absent. Clearing the injected failure and retrying installed 00200 through 00700. This observation covers that specific failure and version. Connection loss during commit and other runner versions remain unverified.

1. Stop at the first failure. Record the CLI version, migration filename, failing statement, SQLSTATE and sanitized message.
2. Compare the versions in `supabase_migrations.schema_migrations` with the seven filenames and inspect the affected objects and grants. A connection failure can leave the outcome uncertain.
3. If both the history entry and schema changes are absent, resolve the cause and rerun the CLI against the same approved target. If both are complete, verify the next pending version.
4. If history and objects disagree, preserve the evidence for review before any repair or replay. Avoid blindly reapplying these fresh-schema definitions.
5. Verify the ordered history and run the [standalone checks](../DB-03B-remediation-report.md#standalone-sql-verification) on a disposable database.

## Reference mapping

| v2.2 files | V3 treatment |
|---|---|
| 0001, 0003–0006 | Reuse account structure and registration defaults. Reconstruct audit storage from the referenced fields. Keep privileged review under database-owner control. |
| 0007, 0018 | Preserve JSONB profile storage, revision semantics, ownership and shared settings. |
| 0012, 0013, 0015, 0016 | Preserve application statuses and evidence checks. Replace queue-row locking with per-user uniqueness. Restore the description and preserve both URLs. Bind events to confirmed Applications. |
| 0019, 0020 | Retain session leases and protected writes. Allow the owner to read approval status before acquiring a lease. |

## Outstanding administrative dependency

[0002](../reference/v2.2_sql/0002_admin_authorization.sql) checks a trigger. [0006](../reference/v2.2_sql/0006_admin_rpc_concurrency_fi.sql) renames an earlier administrative function whose body is missing. [0020](../reference/v2.2_sql/0020_enforce_single_account_session.sql) delegates to that body.

The administrative actions, allowed transitions and operator safeguards still require a Solution Architect decision. The fresh initialization has no dependency on either administrative RPC. During the pilot, a trusted database owner can review an account using the audited operation described in the [implementation report](../DB-03-implementation-report.md).

[Final schema](DB-03-schema.md) · [Database tests](../../supabase/tests/) · [DB-03B remediation](../DB-03B-remediation-report.md)
