# BE-01 backend implementation

**Current checkpoint** · See the [BE-01B remediation report](BE-01B-remediation.md) for the current migration, origin policy, session recovery, replay behavior and test results. The [BE-01A findings](BE-01A-security-review.md) describe the earlier working tree.

**Original BE-01 scope.** All seven MVP operations are implemented in the existing [app-api Edge Function](../../../supabase/functions/app-api/index.ts). Local verification passed. The development extension still uses MockApiAdapter. No deployment, hosted database access, migration changes, shared contract edits or frontend changes were made.

- [Endpoint inventory and contract compatibility](contracts.md)
- [Security checks, concurrency results and verification limits](security-verification.md)

## Implementation

| Area | Implementation |
| --- | --- |
| Authentication and routing | [Authentication](../../../supabase/functions/app-api/shared/auth.ts), [validation](../../../supabase/functions/app-api/shared/validation.ts), [response helpers](../../../supabase/functions/app-api/shared/response.ts) and [error handling](../../../supabase/functions/app-api/shared/errors.ts) share a single request path. |
| Identity | [Route](../../../supabase/functions/app-api/routes/identity.ts) and [service](../../../supabase/functions/app-api/modules/identity/service.ts) support pre-lease status and authorized reads. |
| Candidate Profile | [Routes](../../../supabase/functions/app-api/routes/profile.ts), [service](../../../supabase/functions/app-api/modules/candidate-profile/service.ts) and [validation](../../../supabase/functions/app-api/modules/candidate-profile/validation.ts) use the existing JSONB record and revision RPCs. |
| Application Workflow | [Routes](../../../supabase/functions/app-api/routes/applications.ts), [service](../../../supabase/functions/app-api/modules/application-workflow/service.ts) and [validation](../../../supabase/functions/app-api/modules/application-workflow/validation.ts) cover history, details and the restricted confirmation transaction. |
| Database access | The [request-scoped client](../../../supabase/functions/app-api/infrastructure/database/client.ts) enforces owner filters, response validation and separate credentials for confirmation. |

## Original BE-01 verification results

| Local check | Result |
| --- | --- |
| Deno 2.9.9 checks and lint, TypeScript 5.9.3 | Passed |
| Deno endpoint and unit tests, network disabled | 16 passed |
| PostgreSQL 17.12, initialized from the seven unchanged migrations | Four existing SQL verification scripts passed and rolled back |
| Handler integration against real local PostgreSQL with simulated Auth and PostgREST | Passed, including three simultaneous confirmation pairs, concurrent profile edits, two candidate accounts and competing sessions |
| Existing Node tests for FE-02, FE-05, FE-06, FE-07, FE-08 and FE-09 | 33 passed |

The database run identified two serialization issues. The [test transport](../../../tests/be01/transport.mjs) now asks PostgreSQL for JSON so the Node driver’s raw bigint strings do not change revision types. The API now normalizes timestamp offsets to UTC while preserving fractional precision, keeping confirmation and history consistent. The [harness](../../../tests/be01/cluster.mjs) stopped and removed the disposable cluster after the run. Browser suites were not rerun for this backend milestone.

## Repeat locally

The Windows x64 run used Node 24.22.0, the repository’s existing development packages and cached test tools installed only under ignored `.tmp/be01`. The offline setup assumes those packages are in the npm cache. No project dependency or lockfile change is needed. Run from the repository root.

```powershell
npm.cmd install --offline --ignore-scripts --no-audit --no-fund --prefix .tmp/be01 --no-save --package-lock=false @deno/win32-x64@2.9.9 @embedded-postgres/windows-x64@17.12.0-beta.19 pg@8.23.1
$deno = (Resolve-Path -LiteralPath .tmp/be01/node_modules/@deno/win32-x64/deno.exe).Path
$env:DENO_NO_UPDATE_CHECK = "1"
$env:DENO_DIR = (Resolve-Path -LiteralPath .tmp/be01).Path
npm.cmd exec --offline --yes --ignore-scripts --package=typescript@5.9.3 -- tsc -p supabase/functions/tsconfig.json
& $deno lint --no-config supabase/functions/app-api
& $deno test --no-config --no-lock --cached-only --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY supabase/functions/app-api
node tests/be01/postgres.mjs --backend-only
```

With the FE-02 through FE-09 sources present, run the additional integration and regression checks.

```powershell
node tests/be01/postgres.mjs
node --test tests/be01/access.mjs
node --test tests/fe02-session.mjs tests/fe05-normalization.mjs tests/fe06-validation.mjs tests/fe07-renderer.mjs tests/fe08-confirmation.mjs tests/fe09-client.mjs
```

The tests supply their own synthetic environment values. No linked project, hosted credentials, Docker or live employer page is required. The database test creates a fresh password-protected cluster on a loopback port and checks its data directory before running any migration.

## Deployment dependencies

1. Obtain Solution Architect approval for a separate deployment and hosted verification. No remote operation is part of BE-01.
2. Check the target function environment, gateway JWT verification mode and project signing configuration. The server needs `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Only confirmation requires the last key. Keep all privileged credentials server-side.
3. Verify the hosted Auth, RLS, Data API response shape, row limits, lease rejection and replay behavior with disposable identities. The supplied [DB-05 evidence](../../DB-05-live-verification.md) predates these handlers.
4. In a separately approved integration step, connect the worker’s real authentication and lease operations, identity and profile HTTP mappings, and FE-08/09 transports. Verify extension access to the approved function origin. Review the legacy-status visibility limitation documented in the contract report before using historical records.
