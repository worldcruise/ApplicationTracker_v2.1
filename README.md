# Application Tracker v3

Chrome Manifest V3 extension with a TypeScript side panel and one Supabase Edge Function. See the [technical design](docs/Application_Tracker_v3_MVP_TDD.md) for MVP scope and contracts.

## Build the extension

Requires Node.js 22 or later.

```sh
npm ci
npm run build
```

Open `chrome://extensions` in Chrome 116 or later, enable **Developer mode**, and load `dist/extension` as an unpacked extension. Click the extension’s toolbar action to open the side panel. The five tabs currently show placeholders. The content bundle is built but stays inactive until an integration registers it.

## Run the API locally

Install the Supabase CLI and run Docker. From the repo root, run:

```sh
supabase start
supabase functions serve app-api
```

The local API base is `http://127.0.0.1:54321/functions/v1/app-api/v1`. Send a Supabase access token as `Authorization: Bearer <token>`. The confirmation route verifies the candidate and calls the restricted database function. The six other routes return HTTP 501 pending implementation. The variables in `.env.example` are reserved for the extension integration.

The [DB-03 implementation report](docs/DB-03-implementation-report.md) describes the fresh v3 schema. The [DB-03B remediation report](docs/DB-03B-remediation-report.md) covers confirmation security and standalone SQL verification without Docker or pgTAP.

## Layout

- `extension/` contains the Chrome entry points, feature modules, and integrations.
- `supabase/` contains the single API function, database migrations, and verification SQL.
- `shared/` contains contracts used by both runtimes.
- `docs/` contains the technical design and future architecture and decision records.
