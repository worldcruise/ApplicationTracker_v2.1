# DB-03B · Database review remediation

**Ready for Solution Architect review** · Local and static verification completed on 2026-12-21.

The seven fresh-project migrations retain the eight application tables, their relationships and the TDD request and response contracts. The approved API changes cover the confirmation entry point, authentication, URL validation and the restricted RPC call. All database execution used isolated local PostgreSQL.

## DB-03A findings

| Finding | Severity | Remediation | Verification |
|---|---|---|---|
| Direct confirmation RPC | High | [app-api](../supabase/functions/app-api/routes/applications.ts) verifies the caller through [Supabase Auth](../supabase/functions/app-api/shared/auth.ts). Only `service_role` among API roles can execute the [confirmation RPC](../supabase/migrations/20261221000700_confirm_job_submission.sql). | Denial for anonymous and authenticated callers, successful service invocation with a null service JWT subject, rejection of missing, mismatched, expired and unauthorized context |
| Migration transaction boundaries | Medium | All [seven migrations](../supabase/migrations/) delegate transaction control to the CLI. PL/pgSQL blocks and rollback-only test transactions remain. | Parser found zero migration-level transaction controls. CLI 3.7.0 applied, skipped, failed under fault injection and recovered as described below. |
| Stale audit actor | Medium | The [audit trigger](../supabase/migrations/20261221000300_account_audit.sql) resolves an approved admin with a live session or consumes the restricted owner's explicit reviewer setting. It writes the actor and timestamp, appends immutable history and revokes the target lease transactionally. | Missing and non-admin actors, stale attribution and unverified bootstrap fail. A valid admin overrides a conflicting row value. |
| URL validation | Low | [Boundary validation](../supabase/functions/app-api/shared/validation.ts) parses both URLs, checks HTTP(S), hostname syntax, ports and malformed input before confirmation. PostgreSQL retains its basic checks. | Both fields exercised with invalid values. Valid HTTP, HTTPS, internationalized hostnames and IPv6 accepted. |
| SQL test runner | Low | Four independent SQL files run using a PostgreSQL client. Each owns its test transaction. | All four passed after fresh initialization and again after recovery. |

### Confirmation trust boundary

The handler sends the exact candidate bearer token to the project's Auth user endpoint. It checks the verified user's UUID against the token subject, requires the authenticated role, checks expiry and extracts the UUID session claim from that same token. Unknown submission fields, including caller-supplied identity and company keys, fail before the service call. [Supabase Auth verification](https://supabase.com/docs/reference/javascript/auth-getuser) · [Session claims](https://supabase.com/docs/guides/auth/sessions)

The handler uses the server's service credential for the RPC with three separate parameters. The database locks the approved candidate and matching unexpired lease rows, validates the snapshot, generates the company key and saves the Application and event together. The public response carries the Application with HTTP 201 for creation and 200 for replay. Both conflict cases return 409. Upstream diagnostics stay out of client responses.

Keep `SUPABASE_SERVICE_ROLE_KEY` in the Edge Function environment. Database grants identify the service role. Any other holder of that privileged key would have the same authority. No extension or client configuration needs the key.

## Standalone SQL verification

**Setup.** Use a disposable, empty UTF-8 PostgreSQL database with the prerequisites in the [dependency report](architecture/DB-03-migration-dependencies.md#environment-prerequisites). Apply the seven migrations in their listed order. The local exercise used simulated Supabase Auth users, JWT helpers, API roles and permissive default grants. Both account tests require an empty pilot population for first-admin bootstrap.

**Roles.** Start each script in a separate session as the migration and table owner with permission to create synthetic Auth users, create temporary functions, alter the test tables and switch to `anon`, `authenticated` and `service_role`. The scripts set transaction-local claims and roles. Use a database owner connection for the test runner, never an extension credential.

| Order | File | Coverage |
|---|---|---|
| 1 | [00_schema.sql](../supabase/tests/00_schema.sql) | Schema, RLS, protected function grants and absence of the former one-argument RPC |
| 2 | [01_company_normalizer.sql](../supabase/tests/01_company_normalizer.sql) | 22 normalization cases |
| 3 | [02_accounts_and_sessions.sql](../supabase/tests/02_accounts_and_sessions.sql) | Pending visibility, reviewer identity, bootstrap, lease renewal, expiry, takeover and suspension |
| 4 | [03_candidate_workflow.sql](../supabase/tests/03_candidate_workflow.sql) | Revision checks, service-only confirmation, ownership, replay, collisions and forced event failure |

**Execution.** The verified runner used Node PostgreSQL driver `pg` 8.23.1, one fresh connection per file and the complete file as a single SQL request. It failed on the first error and required the last result to be `ROLLBACK`. Standard `psql` can run the same SQL directly. From the repository root, use the disposable database's local port and database name in the following PowerShell example.

```powershell
$testPort = Read-Host 'Disposable PostgreSQL port'
$testDatabase = Read-Host 'Disposable test database'
foreach ($testFile in @('00_schema.sql', '01_company_normalizer.sql', '02_accounts_and_sessions.sql', '03_candidate_workflow.sql')) {
    psql -X -h 127.0.0.1 -p $testPort -U postgres -d $testDatabase -v ON_ERROR_STOP=1 -f "supabase/tests/$testFile"
    if ($LASTEXITCODE -ne 0) { throw "SQL verification failed in $testFile" }
}
```

**Cleanup and diagnostics.** A successful file ends with `ROLLBACK`. A failed file must stop immediately. Disconnect or roll back the failed transaction before retrying. Capture the filename, statement or line, SQLSTATE, assertion message and CLI/server versions. Keep credentials, JWTs and profile data out of reports. Discard the disposable database after verification. The workflow test temporarily installs a failing event constraint and requires an isolated database. These checks use native PostgreSQL assertions and require neither Docker nor pgTAP.

## Local verification

- **Supabase CLI 3.7.0 and PostgreSQL 17.12.** An unlinked scratch workspace held copies of the seven migrations. `migration up` used an explicit loopback database URL. The initial run recorded the seven ordered versions. A second run added no entries. The CLI reported that the `--db-url` option used in this check is deprecated for v4.
- **Failure and recovery.** A disposable trigger rejected the history insert for migration 00200. The CLI exited 1. The earlier migration and its history row survived. Neither the new lease table nor acquisition function existed, and history contained only 00100. After the test trigger was removed, the CLI applied the six remaining versions. This result is specific to this failure scenario. [Recovery procedure](architecture/DB-03-migration-dependencies.md#cli-failure-and-recovery)
- **Concurrency.** Two connections contended on lease acquisition, profile creation, stale update, identical replay, normalized company collision and queue-ID conflict. All six checks passed. Each distinct successful confirmation produced one event.
- **Deno 2.9.9.** Type checking, lint and five [boundary tests](../supabase/functions/app-api/routes/applications_test.ts) passed. The tests used synthetic credentials and mocked network responses. Run them with `deno test --no-config --no-lock --allow-env=SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY supabase/functions/app-api/routes/applications_test.ts`. Network access is unnecessary.
- **Handler and PostgreSQL.** A temporary test adapter simulated Auth and translated the handler's RPC request into a parameterized call under the actual local `service_role`. Creation, replay, both conflicts, invalid URLs and an expired lease returned 201, 200, 409, 409, 422 and 403. The six concurrency checks and this adapter were supplemental local checks outside the four SQL files.

## Remaining limitations

Hosted Supabase Auth, the Edge gateway, PostgREST, deployed secrets, target ICU collation and effective hosted grants await explicit approval for verification. Interrupted commits and migration recovery on other CLI versions remain untested. The administrative RPC design is still deferred. Pilot review uses the [restricted owner procedure](DB-03-implementation-report.md#v3-replacement-for-the-missing-audit-definition).
