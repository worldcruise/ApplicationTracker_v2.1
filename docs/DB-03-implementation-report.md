# DB-03 · Fresh v3 database implementation

**Prepared for Solution Architect review** · 2026-12-21

Seven versioned migrations define eight application-owned tables, 21 functions, 10 triggers and 14 RLS policies. Supabase provides Auth. The [DB-03B remediation report](DB-03B-remediation-report.md) records the revised confirmation boundary and local verification. Deployment requires separate approval.

[Final schema diagram](architecture/DB-03-schema.md) · [Migration order and dependencies](architecture/DB-03-migration-dependencies.md) · [Migrations](../supabase/migrations/) · [Verification SQL](../supabase/tests/) · [MVP TDD](Application_Tracker_v3_MVP_TDD.md)

## Access and account approval

Registration creates an identity profile, pending user access and settings. Identity metadata can supply a display name. Database defaults determine role and approval status. An authenticated user can read their own `account_access` row before acquiring a lease.

Approved accounts acquire a ten-minute lease using the JWT session ID. The same session can renew it. A competing session receives `already_in_use` until release or expiry. Changing the role or approval status revokes the current lease. Profile and submission writes hold shared locks on the approval and lease rows through commit.

| Actor | Permitted access |
|---|---|
| Anonymous | No application data or RPC access |
| Authenticated account before a lease | Own approval record and session operations subject to their checks |
| Approved candidate with a lease | Own profile, settings, Applications and events. Direct edits limited to identity display name and shared preferences. Profile writes use the candidate RPCs. Confirmations go through `app-api`. |
| Service role | Execute `confirm_job_submission(uuid, uuid, jsonb)` with verified candidate and session IDs. Application tables stay protected against direct writes. |
| Approved admin with a lease | Read identity profiles, account access, audit history, Candidate Profiles and settings. Application and event reads stay owner-scoped. |
| Database owner | Restricted pilot review and maintenance. API roles receive no direct account approval or lease-table privileges. |

### V3 replacement for the missing audit definition

The audit table uses the seven fields referenced by [v2.2 bootstrap](reference/v2.2_sql/0003_first_admin_bootstrap.sql), plus a UUID primary key and `created_at`. Actor and target UUIDs survive Auth deletion. The trigger records previous and new role/status, reviewer and time in the same transaction as the change. It uses `promote` for a user becoming an admin and the v3 label `access_change` for other changes. Audit edits, deletion and truncation are blocked.

For the restricted pilot operation, the table owner verifies the administrator's identity and the intended target. In a dedicated transaction without JWT claims, set `SET LOCAL app.review_actor_id = '<verified administrator UUID>'` immediately before updating the single target's role or status. Check the affected row and audit entry before committing. Roll back a failed or unintended operation. The trigger consumes the actor setting on a successful change and checks that the actor is an approved administrator. For the first administrator only, the operator supplies the verified pending user's own ID and promotes that account to approved admin while no admin exists.

When a privileged operation has an authenticated subject, the trigger checks the administrator's active lease and approved role. It derives the actor from that subject. Every role or status change overwrites `reviewed_by` and `reviewed_at`, appends audit history and invalidates the target's lease in one transaction. Authenticated users, including admins, lack direct update privileges on `account_access`.

**Open design dependency** — The original `admin_manage_account_internal()` implementation is missing. Both the administrative RPC and its wrapper await approved action and transition rules. This dependency affects administrative automation only.

## Candidate Profile and settings

- `create_candidate_profile(p_profile jsonb)` derives the owner from `auth.uid()`, generates the ID, initializes revision 1 and rejects a second profile with `PROFILE_ALREADY_EXISTS`.
- `update_candidate_profile(p_expected_revision bigint, p_profile jsonb)` compares the revision in the update predicate. A successful write returns the saved row with an incremented revision and refreshed timestamp. Stale writes raise `REVISION_CONFLICT`. Missing rows raise `PROFILE_NOT_FOUND`.
- The payload uses the canonical TDD §7.2 profile object. `profileName` supplies `display_name`. Original resume content remains in `resumeData`. Employment and education items have typed fields. Languages, skills and websites retain their array shape because their item schemas are unspecified.
- The MVP settings row retains `shared_preferences`, timestamps and revision. The TDD identifies no MVP use for the former daily goal or timezone fields. IndexedDB and folder operations remain extension responsibilities.

## Application confirmation

`app-api` verifies the bearer token with Supabase Auth and parses both HTTP(S) URLs before calling `confirm_job_submission(p_user_id uuid, p_session_id uuid, p_submission jsonb)` as `service_role`. The first two arguments come from verified identity and session claims. The third retains the exact TDD §8.8 object. The database rejects extra fields, checks candidate eligibility and the active session, and validates the snapshot and evidence. Salary must be a string and may be empty. Evidence contains a nonblank provider and one approved method within the v2.2 4 KiB limit.

The stored generated column applies NFKC, root-locale lowercase, punctuation and whitespace folding, then removes recognized trailing legal suffixes. It preserves the employer's display spelling. Empty keys fail validation. The company and queue uniqueness rules cover archived and soft-deleted rows.

| Submission outcome | Database result |
|---|---|
| First valid submission | `replayed = false` plus the saved Application, initially `applied`, and one committed `submission_confirmed` event |
| Identical retry | `replayed = true` plus the existing Application. No second event or revision change. |
| Same queue ID with changed input | `IDEMPOTENCY_CONFLICT` (SQLSTATE `PT409`) |
| Another queue ID for the same normalized company | `DUPLICATE_COMPANY` (SQLSTATE `23505`) |
| Failure to append the event | The Application insert rolls back. |

The result contains `application` and `replayed`. The Application uses camelCase fields and a UTC timestamp. Its stored company key stays internal. Status compatibility includes `applied`, `screen`, `interview`, `offer`, `rejected` and `archived`. Event history is append-only for retained accounts. The existing Auth ownership cascade removes a deleted user's application data.

## Original DB-03 verification results

The PostgreSQL parser accepted all seven migration files and all four verification scripts. The ordered sequence initialized an empty PostgreSQL 17.12 database with test doubles for Supabase roles, Auth users and JWT helpers. The local fixture also simulated permissive default API grants. A second initialization with an existing synthetic Auth identity provisioned a pending user with default settings. Catalog checks confirmed RLS on all eight tables and matched all 62 column names and types in the schema diagram.

Each script runs as the migration owner in a disposable, initialized test database. Use a fresh session for each file, stop on errors and require the final `ROLLBACK`. The scripts use native SQL and PL/pgSQL assertions. The workflow test temporarily adds a failing constraint to exercise transaction rollback.

| Script | Result |
|---|---|
| [00 · Schema](../supabase/tests/00_schema.sql) | Passed RLS, grants, function protections, generated key and excluded-table checks |
| [01 · Company normalization](../supabase/tests/01_company_normalizer.sql) | Passed 22 cases including Unicode, punctuation, repeated suffixes and distinct employers |
| [02 · Accounts and sessions](../supabase/tests/02_accounts_and_sessions.sql) | Passed approval visibility, audit protection, lease renewal, contention, expiry, release and suspension |
| [03 · Candidate workflow](../supabase/tests/03_candidate_workflow.sql) | Passed profile validation and revisions, ownership, direct write denial, snapshot persistence, replay, duplicate handling, legacy statuses and forced rollback |

Six additional local checks used two concurrent connections. The second connection waited on an uncommitted lease acquisition, first profile creation, revision update, identical confirmation, company collision or conflicting queue reuse. Each returned the expected outcome after the first connection committed. Three successful distinct confirmations produced exactly three Applications and three events. A separate Auth deletion check retained the audit entry.

**Remaining environment check** — The linked development project has not been contacted. Its Auth hooks, JWT behavior, ICU availability and effective grants still require verification after explicit approval. The extension-side normalizer can reuse the SQL test cases when that implementation is scheduled.
