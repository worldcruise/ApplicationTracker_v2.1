# BE-01D · Candidate Profile validation

**Ready for Solution Architect review. Deployment remains on hold.** Both BE-01C examples were reproduced locally before correction. All 103 cases now agree across the Deno API and both authenticated PostgreSQL RPCs.

Reviewed on 2026-12-22 against `dev` at BE-01B commit `818f99fc986026a443ff15fb4bd683e1307d666a`. Only [pending migration 8](../../../supabase/migrations/20261222000100_validate_candidate_profile.sql), verification files and this report changed. The API, shared contracts and seven applied migration files are unchanged.

## API and SQL consistency

| Input | POST and PUT | Authenticated create and update |
| --- | --- | --- |
| U+FEFF alone, spaces alone, whitespace mixed with U+FEFF | 422 `INVALID_PROFILE` | `23514` on `candidate_profiles_valid_payload` |
| Ordinary name or a valid name surrounded by U+FEFF | Accepted, original string returned | Original string preserved in `display_name` and JSONB |
| `https://example.123/`, encoded numeric suffixes, malformed hosts, invalid IP addresses | 422 `INVALID_PROFILE` | Same check violation |
| Valid HTTP(S), Unicode and Punycode examples, IPv4 and bracketed IPv6 | Accepted | URL preserved exactly |

The [API name check](../../../supabase/functions/app-api/modules/candidate-profile/validation.ts#L89-L114) trims solely to detect a blank name. [SQL lines 196–200 and 226](../../../supabase/migrations/20261222000100_validate_candidate_profile.sql#L196-L226) use the same 25 [ECMAScript trim characters](https://tc39.es/ecma262/multipage/text-processing.html#sec-trimstring). Neither write path strips a valid name's boundary characters.

The [API URL validator](../../../supabase/functions/app-api/shared/validation.ts#L46-L60) uses the runtime URL parser. [SQL website validation](../../../supabase/migrations/20261222000100_validate_candidate_profile.sql#L116-L186) checks bracketed IPv6 separately and normalizes the host for comparison. A numeric final label must parse as part of a valid [IPv4 address](https://url.spec.whatwg.org/#concept-host-parser). This prevents mixed DNS names from passing while allowing shortened and hexadecimal IPv4 forms. The [private Punycode helper](../../../supabase/migrations/20261222000100_validate_candidate_profile.sql#L46-L114) checks encoded labels using [RFC 3492 section 6](https://www.rfc-editor.org/rfc/rfc3492#section-6).

### Results on disposable PostgreSQL 17.12

The [matrix](../../../tests/be01/postgres.mjs#L216-L452) ran each case through `POST /v1/profile`, `PUT /v1/profile`, `create_candidate_profile(jsonb)` and `update_candidate_profile(bigint,jsonb)`. The Deno run also called the API validator independently so a database rejection could not mask an API acceptance.

| Case group | Cases | Four write paths |
| --- | ---: | ---: |
| Original negative matrix, including spaces only | 47 | 188 rejections |
| Added blank names and malformed websites | 3 + 29 | 128 rejections |
| Accepted names and websites | 4 + 20 | 96 successful writes |
| **Total** | **103** | **412 matching outcomes** |

Rejected creates left no row. Rejected updates preserved revision 1. Accepted writes returned revisions 1 and 2 with exact profile data. Stale updates and concurrent edits retained the existing revision protections. Separate owners prevented uniqueness errors from masking validation results.

## Migration and security verification

The [local harness](../../../tests/be01/cluster.mjs) initialized fresh UTF-8 clusters bound to loopback, applied all eight migrations in filename order, ran all four SQL scripts to their final `ROLLBACK` and removed the clusters. All seven files from `20261221000100` through `20261221000700` matched their Git blobs in `1954344c85e9d0da0379c6134f151a2c27f1e5d8`. The sole pending migration is `20261222000100_validate_candidate_profile.sql`.

| Verification | Result |
| --- | --- |
| [00_schema.sql](../../../supabase/tests/00_schema.sql) | Passed. RLS on all eight tables, authenticated Profile RPC grants, service-only confirmation, empty search paths and no API role execution on private validation helpers. |
| [01_company_normalizer.sql](../../../supabase/tests/01_company_normalizer.sql) | Passed the existing normalization cases. |
| [02_accounts_and_sessions.sql](../../../supabase/tests/02_accounts_and_sessions.sql) | Passed approval, audit and session checks. |
| [03_candidate_workflow.sql](../../../supabase/tests/03_candidate_workflow.sql#L85-L164) | Passed both Profile RPC regressions, revision and ownership checks and the existing submission workflow. |
| Deno 2.9.9 | Passed the backend integration matrix, all 18 offline API tests and lint on 18 files. |
| Node 24.22.0 | `node tests/be01/postgres.mjs` passed the same four write paths and the existing FE-04, FE-08 and FE-09 client checks. |

## Limits and release decision

- The [test transport](../../../tests/be01/transport.mjs) runs the real handler with simulated Auth and PostgREST. Roles, constraints, RLS, triggers and RPCs execute in PostgreSQL. No remote database or deployed Edge Function was accessed.
- Deno rejected all six malformed `xn--` fixtures before persistence. Node's URL parser accepts some of these inputs, so the Node run checks their final HTTP and SQL results. The SQL checks cover the tested host forms and do not reproduce every Unicode IDNA mapping.
- Before any separately approved deployment, recheck the target, history, existing data compatibility and absence of a conflicting `private.profile_punycode(text)` helper. Replacing the predicate does not rescan existing rows. Apply only migration 8 if the first seven remain recorded.
