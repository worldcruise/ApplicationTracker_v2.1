# BE-01 security verification

See the [BE-01B remediation report](BE-01B-remediation.md) for the subsequent verification and the read-only catalog comparison.

**Original BE-01 result** — Local checks passed with disposable identities. Auth and PostgREST were simulated. PostgreSQL enforced the actual migrated roles, RLS, constraints, trigger behavior and transaction boundaries. No hosted request, employer submission or deployment occurred.

## Authentication and privilege boundaries

1. The [entry point](../../../supabase/functions/app-api/index.ts) requires authentication for every matched operation. [Authentication](../../../supabase/functions/app-api/shared/auth.ts) sends the exact bearer to the configured Supabase Auth user endpoint with the anonymous project key. It uses claims only after Auth accepts the token. Subject and returned user ID must match. The role must be `authenticated`, expiration must be in the future and session ID must be a UUID. The handler does not log tokens, requests, profiles, jobs or raw database failures.
2. The [database client](../../../supabase/functions/app-api/infrastructure/database/client.ts) forwards the candidate bearer on table reads and profile writes in line with [Supabase Auth context guidance](https://supabase.com/docs/guides/functions/auth-legacy-jwt). All select queries include the verified owner. A mismatched returned owner fails the request. Responses use `Cache-Control: no-store`. Upstream redirects are refused.
3. Identity reads only the signed-in account’s status, ID and internal role. The public result omits role, reviewer and audit information. Protected reads require an approved ordinary candidate. RLS checks the current lease. If RLS returns zero rows, the service checks visibility of the caller’s provisioned `profiles.id` under the restrictive active-session policy before returning an empty list or a missing record. No heartbeat or acquisition occurs during a read.
4. The existing [profile RPCs](../../../supabase/migrations/20261221000500_candidate_profiles.sql) enforce ownership, approval and lease locks. POST accepts no record ID or revision. PUT uses one expected-revision write. Before sending the JSONB argument, the API checks the wrapper, nested keys, repeatable entries, scalar types, nonnegative integer file size and empty compatibility strings. It rejects binary media types, extra file fields and recognizable encoded document payloads. It also checks the returned owner, profile and next revision.
5. Only [confirmation](../../../supabase/functions/app-api/modules/application-workflow/service.ts) uses the restricted [confirmation RPC](../../../supabase/migrations/20261221000700_confirm_job_submission.sql). The client loads the privileged key for that fixed path only. The verified user and session are separate RPC parameters. The RPC retains the transaction, candidate lookup, account and lease checks, generated company key, both uniqueness constraints and append-only event. The handler compares the full returned snapshot with the request before issuing a successful acknowledgment.
6. [Validation](../../../supabase/functions/app-api/modules/application-workflow/validation.ts) requires two HTTP(S) URLs without embedded credentials, a valid job snapshot, a stable queue ID and exactly `provider` and `method` for evidence. The method must match TDD 7.8 and evidence must fit the existing database size check. Click-only evidence fails. The API validates the candidate-supplied assertion and cannot independently establish that an employer received a submission. FE-08 owns positive signal detection.

## Original BE-01 evidence

| Exercise | Observed result |
| --- | --- |
| [Deno route tests](../../../supabase/functions/app-api/routes/api_test.ts) and [existing confirmation tests](../../../supabase/functions/app-api/routes/applications_test.ts) | 16 passed. All seven operations rejected missing credentials and tokens refused by Auth. Additional cases covered malformed or expired claims, role, subject and session mismatch, forged ownership, invalid evidence, unsafe URLs, missing secrets, malformed receipts, response privacy and service failures. |
| [Local PostgreSQL integration](../../../tests/be01/postgres.mjs) | Pending, rejected, approved and suspended states matched. Administrator access to candidate operations, a competing session and expired leases were denied. Own results stayed isolated across two candidates, including use of the same company and queue ID. |
| Concurrent profile PUTs | Two requests at revision 1 yielded one 200 with revision 2 and one 409. A later stale retry preserved the winning payload. A repeated POST left the single original record intact. |
| Simultaneous identical confirmations | 201 and 200, the same Application ID, one row and one event. |
| Simultaneous changed submissions with one queue ID | 201 and 409 `IDEMPOTENCY_CONFLICT`, one row and one event. |
| Simultaneous independent queue IDs for North LLC and North Inc. | 201 and 409 `DUPLICATE_COMPANY`, one row and one event. |
| Transaction rollback | The existing [SQL workflow suite](../../../supabase/tests/03_candidate_workflow.sql) induced event failure in the disposable database and verified rollback. No failure mechanism was installed on a hosted database. |
| Downstream recovery | The FE-04 client recovered a lost creation response with one POST and retained a later conflicting edit. FE-08 and FE-09 accepted the same UTC record across creation, replay, list and detail. The synthetic Data API capped responses at two rows and the handler returned all four. |

## Remaining verification boundary

The [test transport](../../../tests/be01/transport.mjs) accepts only its synthetic identities and routes calls to local parameterized SQL. The paired tests used independent requests and measured outcomes and final counts. They did not instrument lock timing. Neither the Auth signature check, the gateway’s JWT configuration, the actual PostgREST representation and range headers nor the deployed function’s environment were tested live. The previous [DB-05 report](../../DB-05-live-verification.md) describes a separate hosted database exercise.
