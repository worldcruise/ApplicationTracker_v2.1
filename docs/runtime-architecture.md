# Application Tracker v2.2 runtime architecture

Application Tracker ships as one Manifest V3 Chrome extension. Its background service worker hosts the records, profile, apply, and document services. The web app, native side panel, injected employer scripts, and offscreen document renderer run in their own Chrome contexts and communicate through Chrome messaging.

## Service boundaries and data ownership

| Capability | Interface and responsibility | Owned state |
| --- | --- | --- |
| Records and interviews | `services/records/dock-records-service.js` handles queue edits, application imports and status changes, and recording submissions. `meeting-workflow-service.js` handles scheduling, stage advancement, and meeting follow-up through the same application repository. | Chrome local `appliedList`, meeting events and mutation receipts, and the `dock-job-records:v1` queue and record metadata in the extension's IndexedDB store |
| Candidate profile | `services/profile/profile-repository.js` manages the active candidate and saved snapshots. `single-profile-service.js` handles the `PROFILE_*` operations, using injected parsing and rendering functions. | Chrome local `profile` and the versioned candidate records and active-candidate key in the extension's IndexedDB store |
| Employer application | `services/apply/dock-apply-service.js` manages employer-tab bindings, user-initiated form fill, review, and run recovery. `speedy-submission-service.js` sends confirmed submissions to Records through its operations interface. | Per-window `dock-apply-*` and `speedy-submission-state:v1:*` state |
| Document generation | `services/documents/generation-service.mjs` owns run coordination and result validation. `resume-batch.mjs` schedules generation work through the same service. Resume Studio and offscreen rendering provide the PDF and download adapters. | `ai-agent-document-runs` IndexedDB, provider tab ownership in Chrome session storage, and batch state |

Source paths in the table are relative to `extension/src/`. Feature views and models live under `modules/`. Chrome storage, tabs, runtime messaging, and provider integrations live under `platform/`. The application wires each capability to its dependencies in `apps/background/workspace-services.js` and the worker entry in `compat/service-worker.js`.

## Requests and consistency

- Extension pages and the native side panel send request envelopes with a version, request ID, operation and payload. The worker checks the sender and the operation before invoking a service. The web application can edit records. Employer-form actions require the native dock or its authorized content-script bridge. Submitted-document previews have read-only record access.
- The meeting workflow uses the `meeting-workflow:request` message from the extension web app and side panel. Application writes and meeting mutations run through one `application-repository.js` instance. That repository serializes writes to the shared application ledger. A meeting mutation saves application status, meeting events, and its idempotency receipt in one Chrome storage call.
- The apply and generation services hand record changes to Records through its operations interface. The apply service reads candidate data through the profile repository. The records coordinator passes document requests to injected Studio adapters. Reporting views derive their data from the saved records.
- Existing browser storage keys, database names, packaged routes, and the `dist/autofill_test` installation path carry forward into v2.2. Record export/import still supports CSV and the versioned application JSON, including the saved documents and record history. Queue metadata and the application list retain their existing persistence stores.

## Deployment boundary

The four services are internal capabilities of the extension. Their inputs and storage adapters can be tested separately. Chrome tabs, employer page access, signed-in AI sessions, local files, and the offscreen renderer require the installed extension. Resume parsing and address lookup use external services through dedicated clients. There is a single deployment artifact for the extension and its worker.

## Build and verification

Build scripts copy the static pages and assets from `extension/public/`, vendor libraries from `extension/vendor/`, and inherited Studio entries from `extension/src/compat/` into an isolated runtime directory. The build rewrites source-module imports to the stable package paths in `extension/config/modules.json` and compiles the settings, web UI, and content scripts. The dashboard and queue templates live in `extension/src/templates/`. Build output is assembled under `.tmp/`, validated and tested there, then copied to `dist/` for installation. The test suite reads the same packaged layout that Chrome loads.

The inherited editor, preview, worker, and renderer contain compiled code from the previous Studio source. Their local integration points are editable in `compat/`. Provider adapters, form controls, and PDF dependencies retain their existing browser entry paths.

For flow details, see [settings and dock restoration](settings-action-audit.md), [autofill](autofill-baseline.md), [submission tracking](speedy-submission-integration.md), and [Resume Studio](resume-studio-integration.md).
