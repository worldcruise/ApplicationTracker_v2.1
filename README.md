# Application Tracker v2.2

Application Tracker helps you capture jobs, prepare documents, autofill employer forms, and track applications and interviews from Chrome. The project slug is `application-tracker-v2.2`.

## Build and load in Chrome

Use Node.js 22 or newer. Run `npm ci` for a fresh checkout, then run `npm run build`. On Windows PowerShell, use `npm.cmd` if execution policy blocks the npm script shim.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select `dist/autofill_test`. Chrome lists it as **Application Tracker v2.2**. If it is already loaded from that folder, use **Reload** to keep the same extension identity and stored data.
3. Click the toolbar icon to open the side panel. Sign in with an approved Application Tracker account, then open **Profile settings → Profile** and choose a page to enter your candidate information.

Job, application, meeting, and document data live in the browser. AI generation uses a signed-in ChatGPT or DeepSeek tab. Resume parsing and online address lookup use their existing external services.

Use **Settings → Supabase** to check your connection or sign out and release your account session.

Approved administrators can open **Settings → Users** to find accounts, review access, and view the audit history for each user.

## Repository layout

| Location | Contents |
| --- | --- |
| `extension/src/apps/` | Native side panel, Apply to Job, and worker composition |
| `extension/src/modules/` | Feature models, views, and workflow logic |
| `extension/src/services/` | Records, profile, apply, and document service implementations |
| `extension/src/platform/` | Chrome adapters and signed-in provider integrations |
| `extension/src/content/`, `extension/src/settings/`, `extension/src/shared/` | Injected scripts, settings UI and prompt code, and shared React entry |
| `extension/src/compat/`, `extension/src/templates/` | Inherited Studio entry points and authored build templates |
| `extension/manifest.json`, `extension/config/` | Chrome manifest, package path mappings, and feature test selections |
| `extension/public/`, `extension/vendor/` | Static pages, styles, fonts, icons, and bundled third-party libraries |
| `scripts/build/`, `scripts/verify/` | Package assembly, validation, and Chrome smoke tests. Watch and release scripts live in `scripts/` |
| `tests/`, `docs/` | Workflow fixtures, test cases, architecture, and integration notes |
| `dist/` | Generated Chrome packages |

Start with the worker and data ownership map for service changes. [Runtime architecture](docs/runtime-architecture.md)

## Verify changes

| Command | Result |
| --- | --- |
| `npm run check` | Assembles and validates a temporary package |
| `npm test` | Runs the full test suite on a temporary package |
| `npm run build` | Tests and publishes the integrated extension to `dist/autofill_test` |
| `npm run dev` | Rebuilds the integrated package when an extension source, asset, or configuration file changes |
| `npm run modules` | Lists feature packages |
| `npm run build:module -- record-transfer` | Verifies the selected feature and publishes it to `dist/record-transfer` along with an updated integrated package |
| `npm run build:each` | Verifies every feature and the integrated package |
| `npm run smoke:chrome` | Installs the integrated package in an isolated Chrome profile and checks the native panel, CSV import, JSON export, meetings, Resume Studio, and settings |
| `npm run smoke:chrome -- --each` | Runs the Chrome checks for all feature and integrated packages |
| `npm run build:prompts` | Compiles only the prompt bundles into `.tmp/prompt-bundles` |

Feature packages contain the whole extension and use their own storage when loaded from a separate path. Each feature build selects the tests for its named workflow. Use `CHROME_PATH` if Chrome is installed outside the default location.

| Feature | Workflow |
| --- | --- |
| `record-transfer` | Import and export applications or queued jobs |
| `workspace-reporting` | Dashboard activity, daily goals, and meeting attention |
| `interviews` | Schedule and reschedule meetings, advance stages, and record follow-up |
| `candidate-profile` | Edit your saved profile or import a resume |
| `prompt-library` | Edit instructions and assign generation prompts |
| `job-capture` | Read and capture a job listing |
| `job-queue` | Queue jobs, prepare resumes, and review readiness |
| `applications` | Search and edit submitted records and view saved documents |
| `resume-studio` | Edit CV input, customize templates, and preview resumes |
| `document-delivery` | Preview and export documents |
| `document-generation` | Run and retrieve job analysis, resume, and letter generation |
| `autofill` | Scan an employer form, review its fields, and apply profile data |
| `answer-drafting` | Draft and review answers for selected employer questions |
| `submission-tracking` | Detect a confirmed submission and inspect the recorded application |
