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

The local API base is `http://127.0.0.1:54321/functions/v1/app-api/v1`. Send a Supabase access token as `Authorization: Bearer <token>`. The router recognizes the MVP endpoints and returns HTTP 501 until their services are implemented. The scaffold includes no database migrations and does not connect the extension to Supabase. The variables in `.env.example` are reserved for that integration.

## Layout

- `extension/` contains the Chrome entry points, feature modules, and integrations.
- `supabase/` contains the single API function and future migrations.
- `shared/` contains contracts used by both runtimes.
- `docs/` contains the technical design and future architecture and decision records.
