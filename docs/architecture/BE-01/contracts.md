# BE-01 endpoint inventory and contract compatibility

The [router](../../../supabase/functions/app-api/index.ts) exposes seven operations under one `app-api` function. All seven operations require a candidate bearer token. The [CORS policy](../../../supabase/functions/app-api/shared/cors.ts) handles approved browser preflights before authentication. Write requests use `application/json`. Route paths below are relative to the function root.

## Endpoint inventory

| Method and path | Inputs | Success data | Domain outcomes |
| --- | --- | --- | --- |
| `GET /v1/me` | None | 200 · `{ userId, accountStatus }` | Pending, approved, rejected and suspended accounts can check their own status before acquiring a lease. No account row gives 403. |
| `GET /v1/profile` | None | 200 · CandidateProfileRecord | 404 `PROFILE_NOT_FOUND` only after confirming access. |
| `POST /v1/profile` | `{ profile }` | 201 · CandidateProfileRecord at revision 1 | 409 `PROFILE_ALREADY_EXISTS` leaves the original profile intact. |
| `PUT /v1/profile` | `{ expectedRevision, profile }` | 200 · CandidateProfileRecord at the next revision | 409 `REVISION_CONFLICT` on a stale update. 404 if absent. |
| `GET /v1/applications` | Optional `?status=applied` | 200 · Application array, newest first, `id` ascending for ties | 422 `INVALID_STATUS` for other statuses. Only a successful, authorized empty result yields `[]`. |
| `GET /v1/applications/{applicationId}` | Record ID in path | 200 · Application | 404 `NOT_FOUND` for missing, hidden or foreign records. |
| `POST /v1/applications/confirm` | The eight fields in TDD 8.8 | 201 · Application on creation, 200 on exact replay | 409 `IDEMPOTENCY_CONFLICT` for changed data under one queue ID. 409 `DUPLICATE_COMPANY` for another ID at an already reserved company. 404 if no profile exists. |

Every success uses `{ ok: true, requestId, data }`. Errors use `{ ok: false, requestId, error: { code, message, retryable } }`. Unknown paths return 404. Unsupported methods on known paths return 405 with `Allow`. Unsupported queries and malformed JSON return 400. Invalid profile, evidence or URL data returns 422. Invalid authentication returns 401. Denied access returns 403. Temporary service failures and inconsistent upstream results return 503 with `retryable: true`. Unexpected internal errors return a generic 500. No listed handler remains a 501 placeholder.

## Compatibility by milestone

| Consumer | Contract and evidence |
| --- | --- |
| FE-01, FE-01A and FE-02 | The [identity service](../../../supabase/functions/app-api/modules/identity/service.ts) projects the two fields in [TDD section 8.4](../../Application_Tracker_v3_MVP_TDD.md). Core maps `accountStatus` to its access state. The three existing session RPCs still own acquisition, heartbeat and release. Calling the API never extends the lease. |
| FE-03, FE-04 and FE-04A | The [profile service](../../../supabase/functions/app-api/modules/candidate-profile/service.ts) returns [CandidateProfileRecord](../../../shared/contracts/candidate-profile/index.ts) with `id`, `profile`, `studio`, `revision`, `createdAt` and `updatedAt`. There is no Studio column in the seven migrations. The wrapper uses `studio: {}`, as the mock does for a new profile. No local edit tokens or generated files cross this boundary. |
| FE-05 and FE-09 | [History](../../../supabase/functions/app-api/modules/application-workflow/service.ts) returns only the [Application](../../../shared/contracts/application/index.ts) fields. `role` is the title. `url` → `sourceUrl` and `application_url` → `applicationUrl` remain independent, even when equal. Description, salary including an empty string, queue ID and evidence round-trip. The [real FE-09 transport](../../../extension/src/core/api-client/applications.ts) read the list and detail locally. |
| FE-06 and FE-07 | No server endpoints for generation, drag-and-drop, Logs, draft revisions or document storage. The [profile decoder](../../../supabase/functions/app-api/modules/candidate-profile/validation.ts) accepts structured content and original file metadata. Binary and disclosure placeholders must be empty. |
| FE-08 | The [confirmation adapter](../../../extension/src/core/api-client/confirmation.ts) exercised the handler locally. Input contains `sourceQueueId`, `company`, `role`, `salary`, `description`, `sourceUrl`, `applicationUrl` and `submissionConfirmation`. The response contains the matching snapshot and server ID, status and UTC timestamp. No replay flag is added to the public Application. |

## Decisions for integration review

- The HTTP profile contract distinguishes absence from failure. The test adapter maps only `404 PROFILE_NOT_FOUND` on GET to the [Profile Client](../../../extension/src/modules/candidate-profile/profile-client.ts) missing value. It maps a stale PUT to the client’s revision error. A live adapter must also reload on a duplicate create, preserve edits on transient failures and propagate access loss. Key order follows the editor so the existing lost-acknowledgment comparison works with PostgreSQL JSONB.
- The current [frontend contract](../../../shared/contracts/application/index.ts) exposes only `applied`. History reads show active applied records and omit soft-deleted and legacy-status rows. The database continues to reserve all normalized companies. A hidden record can therefore still produce `DUPLICATE_COMPANY` even when absent from FE-05’s early check. On exact replay of a previously confirmed submission, the acknowledgment reports the original submission with its original ID and timestamp. This acknowledgment never changes a later lifecycle status, deletion marker or the history query. Unknown statuses and non-applied first writes fail closed.
- The public API has no pagination fields. To avoid silently truncating history at the Data API row cap, the server checks [PostgREST counts and ranges](https://docs.postgrest.org/en/stable/references/api/pagination_count.html) and requests any remaining rows. Inconsistent ranges, changed totals or repeated IDs fail the read. This is a sequence of reads without a shared snapshot.
- The development extension still selects MockApiAdapter. The test bridge for FE-04 is isolated from production. The development extension has a single Supabase host permission. Production access remains disabled. Live identity and profile adapter composition is pending. Tracker propagates `401 UNAUTHORIZED` and `403 FORBIDDEN` to the session manager. Only a missing or concealed detail maps HTTP 404 to `NOT_FOUND`.
