# BE-01B · Backend security and reliability remediation

**Ready for Solution Architect review.** The checkpoint replaces six placeholder handlers, preserves the confirmation route and adds one unapplied migration. No deployment or remote write was performed. Production browser access remains disabled until an extension ID is assigned and approved.

## Findings and fixes

| BE-01A finding | Resolution | Evidence |
| --- | --- | --- |
| High · Release integrity | All seven handlers, their services, validators, database client, tests and reports are part of the checkpoint. The manifest change is limited to one host permission. | [Router](../../../supabase/functions/app-api/index.ts) and [endpoint inventory](contracts.md) |
| Medium · Direct Profile RPC validation | The new [migration](../../../supabase/migrations/20261222000100_validate_candidate_profile.sql) replaces the predicate behind `candidate_profiles_valid_payload`. Both authenticated RPCs still check approval, ownership and lease. The update still compares the expected revision in a single statement. | [API validation](../../../supabase/functions/app-api/modules/candidate-profile/validation.ts), [direct SQL checks](../../../supabase/tests/03_candidate_workflow.sql) and [API and RPC comparison](../../../tests/be01/postgres.mjs) |
| Medium · Browser access | [Exact CORS policy](../../../supabase/functions/app-api/shared/cors.ts) and [manifest](../../../extension/manifest.json) authorize the development pairing below. OPTIONS validates the method against the requested route and allows only Authorization and Content-Type. | [Preflight tests](../../../supabase/functions/app-api/routes/cors_test.ts) and [Chrome check](../../../tests/fe09-chrome.cjs) |
| Medium · Tracker session loss | [List and detail transport](../../../extension/src/core/api-client/applications.ts) preserves `UNAUTHORIZED` for 401 and `FORBIDDEN` for 403. Detail 404 keeps `NOT_FOUND`. The [worker](../../../extension/src/background/session-manager.ts) locks the affected scope, clears its local lease and alarm and tells views to hide protected records. | [Restart and stale response tests](../../../tests/be01/access.mjs) and Chrome recovery checks |
| Medium · Retained Application retries | The deployed RPC already includes archived and deleted rows. [Confirmation](../../../supabase/functions/app-api/modules/application-workflow/service.ts) now accepts a validated replay as the original submission acknowledgment. No second migration or change to visibility was needed. | [Receipt checks](../../../supabase/functions/app-api/modules/application-workflow/validation.ts), [original SQL](../../../supabase/migrations/20261221000700_confirm_job_submission.sql) and concurrent PostgreSQL tests |

## Security boundaries

- Chrome 159.0.8154.113 loaded `dist/extension` as `chrome-extension://iakjcdcjigijdnhbillboadndieaffje`. The only new host permission is `https://mhmhxpjyyzydgcikvukz.supabase.co/*`. The server checks the exact origin and configured project. Other origins, the literal `null` origin, other projects and missing project configuration fail preflight. A request without an Origin header gets no CORS grant and still requires authentication. Approved origins receive CORS headers on error responses as well. See [Chrome network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) and [Supabase CORS](https://supabase.com/docs/guides/functions/cors).
- The extension remains in development mock mode. Authenticated transports belong to the background worker. No privileged credential enters the extension. No ATS or parser permission was added. The existing gateway JWT setting is unchanged. The hosted gateway can respond before the handler, so browser preflight and gateway errors still require verification after approval.
- A 401 requires sign-in, including after a worker restart. A 403 requires a fresh account check and, if approved, lease acquisition. The shell hides protected content and reloads authoritative records on recovery. There is no local Application cache. A denial from an older scope cannot lock a replacement session.
- Profile writes require exact object keys and array entries, valid scalar types, required editor values, contact and date checks, at most 25 skills, HTTP(S) websites and a nonnegative safe integer file size. `resumeBase64`, `gender` and `ethnicity` remain empty compatibility strings. Structured résumé metadata stays in `resumeData`. Private validators have empty search paths and no client execution grants.
- Read-only catalog comparison for project `mhmhxpjyyzydgcikvukz` matched the deployed confirmation function body to migration `20261221000700`. SECURITY DEFINER, the empty search path and service-role-only API execution were verified. Its retry lookup uses `(user_id, source_queue_id)` without a status or deletion filter. The handler verifies the entire snapshot and returns the original `applied` submission receipt on exact replay. Current records keep their stored statuses, revisions and deletion dates. Another payload under the same ID returns `409 IDEMPOTENCY_CONFLICT`. A new queue ID at the same normalized company returns `409 DUPLICATE_COMPANY`.

## Verification

| Local check | Result |
| --- | --- |
| Deno, lint and TypeScript | 18 Deno tests passed. Lint and both TypeScript projects passed. All seven routes enforce authentication. |
| Disposable PostgreSQL 17.12 | Eight migrations initialized successfully. Four SQL scripts passed and rolled back. Auth and PostgREST were simulated. The PostgreSQL roles, constraints, RLS, functions, locks and triggers ran locally. |
| Profile validation | 47 invalid profiles rejected by API POST, API PUT, authenticated create RPC and authenticated update RPC. The original row stayed at revision 1. Valid writes, cross-user isolation and stale revision rejection passed. |
| Confirmation | Concurrent fresh submissions and hidden-record retries preserved one row and one event. Exact retries returned the original ID, timestamp and snapshot. Conflict and duplicate codes matched the clients. |
| Frontend | 33 frontend Node tests and four access tests passed. FE-02 through FE-09 passed in Chrome. The Windows native FE-07 run verified chooser denial, grant, revocation, reconnection and byte-matched transfer to both local test inputs. |
| Limitations | FE-05 verified registration and the command listener separately. Chrome DevTools Protocol did not trigger the OS keyboard accelerator. Browser tests used fixtures. No employer application was submitted. |

## Release scope and next review

The seven applied migrations and shared contracts are unchanged. Run [the documented local commands](README.md#repeat-locally) to reproduce the checks. The standalone `--backend-only` path runs SQL and HTTP checks without bundling the extension. The full client and browser suites require the FE-02 through FE-09 working tree and development build.

Only the new validation migration is pending for the development database. Replacing a CHECK predicate protects future writes without scanning or rewriting existing profiles. Before deployment, review any pre-existing nonconforming rows under controlled access. The migration neither repairs nor deletes them. The API and PostgreSQL use different URL parsers, so unusual internationalized names and numeric host spellings require additional review if encountered.

The next decision is approval for development deployment and hosted integration verification. Hosted Auth, gateway behavior, actual PostgREST responses and a live worker sign-in remain untested in BE-01B. No Git push or Supabase deployment is part of this checkpoint.

## Checkpoint inventory

The 40 paths below cover the BE-01 implementation, Deno type support, remediation, tests and documentation. The staged backend was exported separately and passed TypeScript, 18 Deno tests and the disposable PostgreSQL suite using `--backend-only`. The repository base predates the completed frontend. The earlier frontend source tree, assets, unrelated manifest edits, generated builds, local test tools, environment files and credentials were excluded. This checkpoint alone is insufficient to rebuild the full FE-09 extension or run client and browser tests without those frontend sources.

| Directory | Files |
| --- | --- |
| `docs/architecture/BE-01` | `BE-01A-security-review.md`, `BE-01B-remediation.md`, `README.md`, `contracts.md`, `security-verification.md` |
| `extension` | `manifest.json` |
| `extension/src/background` | `session-manager.ts` |
| `extension/src/core/api-client` | `applications.ts`, `mock.ts`, `session-access.ts` |
| `.` | `package-lock.json`, `package.json` |
| `supabase/functions/app-api` | `index.ts` |
| `supabase/functions/app-api/infrastructure/database` | `client.ts` |
| `supabase/functions/app-api/modules/application-workflow` | `service.ts`, `validation.ts` |
| `supabase/functions/app-api/modules/candidate-profile` | `service.ts`, `validation.ts` |
| `supabase/functions/app-api/modules/identity` | `service.ts` |
| `supabase/functions/app-api/routes` | `api_test.ts`, `applications.ts`, `cors_test.ts`, `identity.ts`, `profile.ts` |
| `supabase/functions/app-api/shared` | `auth.ts`, `cors.ts`, `errors.ts`, `response.ts`, `validation.ts` |
| `supabase/functions` | `deno.d.ts`, `tsconfig.json` |
| `supabase/migrations` | `20261222000100_validate_candidate_profile.sql` |
| `supabase/tests` | `00_schema.sql`, `03_candidate_workflow.sql` |
| `tests/be01` | `access.mjs`, `cluster.mjs`, `postgres.mjs`, `transport.mjs` |
| `tests` | `fe09-chrome.cjs`, `fe09-client.mjs` |
