# Application Tracker v3 --- MVP Technical Design Document

**Document status:** Consolidated draft\
**Version:** 1.0\
**Product:** Chrome Extension only\
**Initial pilot:** Approximately 3--10 candidates\
**Architecture:** Modular extension + modular backend + PostgreSQL +
IndexedDB + candidate-local folders\
**Reference baseline:** Application Tracker 2.2 source and its canonical
data-structure documentation

------------------------------------------------------------------------

## Document purpose

This document defines the product scope, architecture, service
boundaries, communication contracts, JSON structures, APIs, database
relationships, workflows, external integrations, document processing,
and minimum security/reliability requirements for Application Tracker v3
MVP.

The document is intentionally technology-flexible at the
business-architecture level. Initial implementation choices are recorded
where useful, but the system's responsibilities and contracts must not
depend unnecessarily on a particular framework or hosting provider.

The v3 design preserves working v2.2 structures and mechanisms where
they remain appropriate. Changes are made to align them with the new MVP
boundaries:

-   The Chrome extension is the only user-facing product.
-   Candidate Profile and original resume information are stored in
    PostgreSQL and cached in IndexedDB.
-   The temporary Job Queue is stored only in IndexedDB.
-   Confirmed Applications and their job snapshots are stored in
    PostgreSQL.
-   Generated resumes and cover letters are stored in candidate-specific
    local folders.
-   ChatGPT and DeepSeek integrations remain browser-based.
-   Employer forms are completed and submitted manually.
-   The extension detects submissions on supported platforms.
-   One submitted position per company per candidate is allowed in MVP.

## Table of contents

1.  Product Scope & MVP Requirements
2.  System Architecture
3.  Frontend Architecture
4.  Backend Architecture
5.  Service Definitions & Boundaries
6.  Service Communication Architecture
7.  JSON Data Contracts
8.  API Specifications
9.  Database Architecture & Relationships
10. End-to-End Workflows
11. AI & External Integrations
12. Document & File Processing
13. Security & Reliability
14. Testing & Deployment Strategy --- reserved for manual design

------------------------------------------------------------------------

# 1. Product Scope & MVP Requirements

## 1.1 Product overview

Application Tracker is a Chrome extension that helps candidates capture
job postings, maintain professional information, generate tailored
resumes, save application documents locally, and track confirmed manual
application submissions.

The MVP provides one unified Chrome Side Panel and a backend for
persistent candidate and application data.

## 1.2 MVP objectives

1.  Provide a centralized interface for managing job preparation and
    submitted applications.
2.  Capture and normalize job postings from supported websites.
3.  Maintain Candidate Profile information.
4.  Generate job-tailored resumes using ChatGPT or DeepSeek.
5.  Preview and download generated resumes.
6.  Store generated resumes and cover letters in candidate-selected
    local folders.
7.  Detect confirmed manual submissions on specifically supported
    employer platforms.
8.  Persist confirmed Applications and submission history.
9.  Synchronize Candidate Profile between PostgreSQL and IndexedDB.

## 1.3 Target users

The initial pilot is intended for approximately 3--10 candidates.

Each candidate has an individual account, Candidate Profile, temporary
Job Queue, confirmed Applications, and their own local Logs folder.

The architecture should allow future growth without introducing
enterprise infrastructure during MVP.

## 1.4 In scope

### Chrome extension

-   Chrome Side Panel.
-   Candidate Profile management.
-   Job Detail Extractor.
-   Add to Queue button.
-   Configurable keyboard shortcut for job capture.
-   Temporary Job Queue.
-   Resume Studio.
-   ChatGPT integration.
-   DeepSeek integration.
-   Resume preview and PDF rendering.
-   Local File Management.
-   Manual application submission tracking.
-   Application Tracker.
-   Background coordination and recovery.

### Backend

-   Authentication and account access.
-   Personal account/workspace context.
-   Candidate Profile persistence.
-   Confirmed Application persistence.
-   Submission confirmation and history.
-   Company-name normalization and duplicate prevention.

### Storage

-   PostgreSQL for Candidate Profile and confirmed Applications.
-   IndexedDB for Candidate Profile cache, temporary Job Queue, pending
    operations, and local directory handles.
-   Candidate-selected local folders for generated documents.

## 1.5 Manual submission scope

The MVP supports submission tracking only.

Included: - Detect submission confirmation on explicitly supported
platforms. - Associate the detected submission with a queued job. -
Record confirmed submissions. - Store submission timestamps and minimal
confirmation metadata. - Update Application Tracker after backend
persistence.

Excluded: - Automated form filling. - Automated clicking of employer
Submit buttons. - Automated application submission. - Interview
scheduling and tracking. - Universal ATS support.

Candidates manually complete and submit employer forms. The extension
observes the result.

## 1.6 AI provider scope

Both existing providers remain supported: - ChatGPT. - DeepSeek.

Provider-specific implementation must be isolated behind adapters.
Resume Studio must receive the same output structure regardless of
provider.

## 1.7 Job and application business rules

-   A captured job is temporary until its application is confirmed.
-   Temporary jobs are stored in IndexedDB, not PostgreSQL.
-   Candidates manually remove jobs they decide not to apply for.
-   Queue records do not automatically expire.
-   A candidate may have only one confirmed application per company
    during MVP.
-   Multiple unsubmitted positions from the same company may exist in
    the temporary queue.
-   Before adding a job, the extension checks existing confirmed
    Applications using normalized company identity.
-   The backend repeats the check and is authoritative.
-   Applications submitted outside Application Tracker cannot be known
    unless the candidate records them.

## 1.8 MVP workflow

1.  Candidate signs in.
2.  Candidate Profile is loaded or created.
3.  Candidate visits a job posting.
4.  Candidate clicks Add to Queue or presses the configured shortcut.
5.  Extension extracts and normalizes job information.
6.  Extension checks whether the candidate has already applied to that
    company.
7.  If not already applied, the job is saved in IndexedDB.
8.  Candidate generates and reviews a tailored resume.
9.  Resume PDF is saved to the candidate's local company folder.
10. Candidate opens the employer application URL.
11. Candidate manually completes and submits the application.
12. Extension detects a supported confirmation signal.
13. Backend persists the Application and submission event.
14. Extension receives acknowledgment and deletes the temporary queue
    item.
15. Application Tracker displays the confirmed Application.

## 1.9 Out of scope

-   Standalone web application.
-   Team Management Portal.
-   Admin dashboard.
-   Multi-user collaboration.
-   Automated autofill.
-   Automated application submission.
-   Interview management.
-   Advanced analytics.
-   Independently deployed microservices.
-   Message brokers and distributed event infrastructure.
-   Cloud storage for generated application documents.
-   Universal ATS compatibility.

## 1.10 MVP success criteria

The MVP is successful when a candidate can: - Sign in and access their
own data. - Create and update Candidate Profile. - Capture a supported
job through the button or keyboard shortcut. - See duplicate-company
warnings for previously recorded applications. - Manage a temporary
queue. - Generate a tailored resume using either AI provider. - Save a
PDF to the candidate's Logs folder. - Manually submit an employer
application. - Have a supported platform's successful submission
detected. - Have the Application persisted in PostgreSQL. - See the
Application in Application Tracker. - Recover from ordinary extension,
network, and file-permission failures without silent data loss or
duplicate Application records.

------------------------------------------------------------------------

# 2. System Architecture

## 2.1 Architectural overview

Application Tracker uses a hybrid local/cloud architecture with three
layers:

1.  **Client layer:** Chrome extension, browser adapters, AI
    integrations, local storage and file management.
2.  **Application layer:** One backend deployment containing independent
    business modules.
3.  **Data layer:** PostgreSQL, IndexedDB and candidate-local folders.

The Chrome extension is the only user-facing application in MVP.

## 2.2 High-level architecture

``` mermaid
flowchart TB
    subgraph EXT["CHROME EXTENSION"]
        UI["Chrome Side Panel"]
        BG["Background Coordinator"]
        CONTENT["Content Scripts"]
        PROFILE["Candidate Profile Client"]
        EXTRACT["Job Detail Extractor"]
        QUEUE["Job Queue Manager"]
        STUDIO["Resume Studio"]
        AI["AI Connector"]
        SUBMIT["Submission Tracker"]
        FILE["Local File Management"]
        TRACKER["Application Tracker"]

        UI <--> BG
        BG <--> CONTENT
        BG --> PROFILE
        BG --> EXTRACT
        BG --> QUEUE
        BG --> STUDIO
        BG --> AI
        BG --> SUBMIT
        BG --> FILE
        BG --> TRACKER
    end

    subgraph LOCAL["CANDIDATE COMPUTER"]
        IDB[("IndexedDB")]
        LOGS[("Logs Folder")]
        FILE <--> IDB
        FILE <--> LOGS
        PROFILE <--> IDB
        QUEUE <--> IDB
    end

    subgraph BACK["ONE BACKEND DEPLOYMENT"]
        API["Authenticated API"]
        ID["Identity / Account Access"]
        CP["Candidate Profile"]
        APP["Application Workflow"]
        API --> ID
        API --> CP
        API --> APP
    end

    DB[("PostgreSQL")]
    BG <-->|"HTTPS / JSON"| API
    ID --> DB
    CP --> DB
    APP --> DB
```

## 2.3 Client layer

  -----------------------------------------------------------------------
  Component                           Responsibility
  ----------------------------------- -----------------------------------
  Chrome Side Panel                   Main user interface

  Background Coordinator              Routes messages and coordinates
                                      workflows

  Content Scripts                     Read supported employer/job pages
                                      and observe submission signals

  Job Detail Extractor                Extracts and normalizes job
                                      information

  Job Queue Manager                   Manages temporary IndexedDB queue

  Candidate Profile Client            Reads local profile cache and
                                      synchronizes with backend

  Resume Studio                       Generates, edits and previews
                                      tailored resumes

  AI Connector                        Coordinates ChatGPT and DeepSeek

  Submission Tracker                  Detects confirmed manual
                                      submissions

  Local File Management               Reads/writes candidate-selected
                                      folders

  Application Tracker                 Displays confirmed backend
                                      Applications
  -----------------------------------------------------------------------

Browser-specific operations remain inside the extension.

## 2.4 Backend layer

The backend is a modular monolith with three business modules:

1.  Identity / Account Access.
2.  Candidate Profile.
3.  Application Workflow.

A shared Authenticated API receives and routes external requests.

No separate Job Intelligence backend is required. Job extraction and
normalization happen in the extension.

## 2.5 Data ownership

  -----------------------------------------------------------------------
  Data                    Authoritative location  Local copy
  ----------------------- ----------------------- -----------------------
  Account identity/access Authentication provider Auth session
                          and PostgreSQL          

  Candidate Profile       PostgreSQL              IndexedDB

  Original resume         Candidate Profile in    IndexedDB profile cache
  information             PostgreSQL              

  Temporary Job Queue     IndexedDB               IndexedDB

  Confirmed Applications  PostgreSQL              Optional UI cache

  Submission history      PostgreSQL              Not authoritative
                                                  locally

  Generated Resume PDF    Candidate local folder  Local folder

  Generated Cover Letter  Candidate local folder  Local folder
  PDF                                             

  `documents.json`        Candidate local folder  Local folder

  Directory handles       IndexedDB               IndexedDB
  -----------------------------------------------------------------------

## 2.6 Storage boundaries

### PostgreSQL

Stores: - Account and access information. - Candidate Profiles. -
Confirmed Application records. - Job snapshots within Applications. -
Submission confirmation and history.

### IndexedDB

Stores: - Candidate Profile cache. - Pending profile changes. -
Temporary Job Queue. - Recoverable workflow state. - Local directory
handles and file-operation state.

### Local folders

Store: - Generated resume PDFs. - Generated cover-letter PDFs. -
`documents.json`.

Generated PDFs and local document metadata are not uploaded to
PostgreSQL.

## 2.7 Architectural rules

1.  The extension is the only user-facing product.
2.  Backend modules have clear ownership and public interfaces.
3.  Browser-specific operations remain in the extension.
4.  PostgreSQL is authoritative for Candidate Profile and confirmed
    Applications.
5.  IndexedDB owns the temporary queue.
6.  Local File Management is the only extension component that accesses
    document folders.
7.  AI providers are isolated behind adapters.
8.  ATS detection is isolated by platform.
9.  The backend is initially one deployment.
10. Future service extraction must not require rewriting unrelated
    business logic.

------------------------------------------------------------------------

# 3. Frontend Architecture

## 3.1 Purpose

The frontend is a Chrome Extension using a modular architecture.

It must support independent feature development, explicit communication
contracts and recovery from interrupted operations.

The design does not require a particular UI framework.

## 3.2 Execution environments

  -----------------------------------------------------------------------
  Environment                         Responsibility
  ----------------------------------- -----------------------------------
  Side Panel                          UI and user interaction

  Background Service Worker           Coordination, messaging and backend
                                      communication

  Content Scripts                     Job extraction and submission
                                      observation

  AI Provider Tabs                    ChatGPT and DeepSeek browser
                                      integration
  -----------------------------------------------------------------------

The service worker can be suspended and restarted by Chrome. Recoverable
workflow state must therefore be persisted rather than held only in
memory.

## 3.3 Extension core

### Message Router

-   Receives extension messages.
-   Validates message envelopes.
-   Routes requests to modules.
-   Associates responses with request IDs.

### Workflow Coordinator

-   Coordinates multi-module workflows.
-   Tracks operation state.
-   Handles recovery.
-   Does not contain all feature business logic.

### Backend API Client

-   Attaches authentication.
-   Sends HTTPS/JSON requests.
-   Normalizes responses and errors.
-   Handles safe retries.

## 3.4 Feature modules

  Module                     Responsibility
  -------------------------- ---------------------------------------------
  Candidate Profile Client   Local profile cache and synchronization
  Job Detail Extractor       Job extraction and normalization
  Job Queue Manager          Temporary queue
  Resume Studio              Resume generation, editing and preview
  AI Connector               ChatGPT and DeepSeek
  Submission Tracker         ATS submission detection
  Local File Management      Local documents and folder permissions
  Application Tracker        Confirmed application display
  PDF Renderer               Converts approved document content into PDF

## 3.5 Candidate Profile Client

PostgreSQL is authoritative. IndexedDB provides the local copy.

Workflow: 1. Load cached profile. 2. Request current cloud profile. 3.
Compare revisions. 4. Preserve pending local changes. 5. Send updates
with expected revision. 6. Update local cache after backend
acknowledgment.

Conflicts must not silently overwrite newer data.

## 3.6 Job Detail Extractor

Components: - Platform identification. - Platform-specific extraction
adapters. - Generic extraction fallback. - Normalization. - Validation.

It returns the minimal Job contract and does not persist permanent job
records.

## 3.7 Job Queue Manager

Stores flat Queue Items in IndexedDB.

Statuses: - `Queued` - `Generating` - `Ready` - `Failed` -
`Submission Pending`

Rules: - No automatic expiration. - Candidate can remove manually. -
Queue survives browser restarts. - Queue is deleted after successful
Application persistence acknowledgment. - A detected submission without
backend acknowledgment does not delete the item.

## 3.8 Resume Studio

Inputs: - Candidate Profile. - Selected Job. - User instructions. -
Selected AI provider.

Output is the exact approved six-field Resume JSON: - `company` -
`title` - `summary` - `skills` - `experience` - `education`

Resume Studio does not modify the original Candidate Profile.

## 3.9 AI Connector

Provides a common interface to ChatGPT and DeepSeek.

Responsibilities: - Provider selection. - Provider tab management. -
Prompt preparation. - Send-intent tracking. - Response monitoring. -
Response capture. - Output validation.

Uncertain prompt delivery must not trigger automatic duplicate
submission.

## 3.10 Submission Tracker

Detects confirmed manual submissions using platform-specific adapters.

It: - Identifies the ATS. - Observes relevant page behavior. - Collects
confirmation evidence. - Associates evidence with a queued job. - Sends
the confirmation to the backend.

It does not fill forms or click employer Submit buttons.

## 3.11 Local File Management

Responsibilities: - Select candidate Logs folder. - Request and verify
permission. - Create company folders. - Save/read PDFs. - Maintain
`documents.json`. - Verify writes. - Repair metadata. - Handle missing
folders and revoked permissions.

Directory handles are stored in IndexedDB and rechecked before use.

## 3.12 Application Tracker

Reads confirmed Application records through the backend API.

It must not infer a successful submission from queue deletion or local
browser state.

## 3.13 Module isolation

-   Modules expose public interfaces.
-   Modules do not access another module's private storage
    implementation.
-   Backend communication is centralized.
-   ATS and AI adapters are independently testable.
-   PDF rendering is separate from AI generation.
-   Local document access is centralized in Local File Management.

------------------------------------------------------------------------

# 4. Backend Architecture

## 4.1 Purpose

The backend securely manages persistent Candidate Profile and confirmed
Application data.

It does not control browser tabs, generate AI responses, render PDFs or
access local folders.

## 4.2 Architectural model

The MVP uses one modular backend deployment containing:

1.  Authenticated API.
2.  Identity / Account Access.
3.  Candidate Profile.
4.  Application Workflow.

All modules use PostgreSQL through controlled data-access interfaces.

## 4.3 Authenticated API

Responsibilities: - Receive HTTPS requests. - Verify authentication. -
Resolve candidate ownership. - Validate JSON. - Route requests. -
Standardize responses and errors.

The API layer does not own business rules or directly implement
individual domain operations.

## 4.4 Identity / Account Access

Responsibilities: - Resolve authenticated user. - Check account
approval. - Resolve personal data ownership. - Provision the initial
personal account context. - Enforce active-session requirements where
enabled.

For MVP, `user_id` is the ownership boundary. A separate physical
`workspaces` table is not required.

Future team and organization support may introduce explicit workspace
entities.

## 4.5 Candidate Profile Service

Owns: - Original personal information. - Contact details. - Employment
history. - Education. - Skills. - Languages. - Original uploaded resume
information. - Candidate preferences and existing profile answers.

Storage: - PostgreSQL authoritative. - IndexedDB local cache.

Profile updates use expected revision checking.

## 4.6 Application Workflow Service

Owns: - Confirmed Applications. - Job snapshots associated with
Applications. - Submission status. - Submission confirmation metadata. -
Application submission history.

There is no standalone permanent Job entity in MVP.

The service receives a normalized Job snapshot from the extension when
submission is confirmed.

It validates the request, normalizes company identity, checks duplicates
and persists the Application.

It does not access IndexedDB.

## 4.7 Internal backend architecture

Each module follows:

  Layer                    Responsibility
  ------------------------ -------------------------
  API Adapter              HTTP translation
  Application Layer        Use-case coordination
  Domain Layer             Business rules
  Repository Interface     Persistence contract
  Infrastructure Adapter   Database implementation

Domain rules must not depend directly on the HTTP framework or database
library.

## 4.8 Backend hosting

Initial implementation: - Supabase Edge Functions. - One function:
`app-api`. - TypeScript/Deno runtime. - Supabase Auth. - PostgreSQL.

Suggested structure:

``` text
supabase/
  functions/
    app-api/
      index.ts
      routes/
        identity.ts
        profile.ts
        applications.ts
      modules/
        identity/
        candidate-profile/
        application-workflow/
      shared/
        auth.ts
        validation.ts
        errors.ts
        response.ts
```

This is one deployment, not three separate Edge Functions.

The business architecture remains replaceable. Another API runtime can
be adopted later without changing public contracts.

------------------------------------------------------------------------

# 5. Service Definitions & Boundaries

## 5.1 Service inventory

### Backend

1.  Authenticated API.
2.  Identity / Account Access.
3.  Candidate Profile.
4.  Application Workflow.

### Extension

1.  Background Coordinator.
2.  Job Detail Extractor.
3.  Job Queue Manager.
4.  Candidate Profile Client.
5.  Resume Studio.
6.  AI Connector.
7.  Submission Tracker.
8.  Local File Management.
9.  Application Tracker UI.
10. PDF Renderer.

These are logical capabilities, not separately deployed microservices.

## 5.2 Ownership matrix

  Responsibility                   Owner
  -------------------------------- --------------------------------
  Authentication                   Supabase Auth
  Account approval                 Identity / Account Access
  Candidate Profile                Candidate Profile Service
  Local profile cache              Candidate Profile Client
  Job extraction                   Job Detail Extractor
  Company normalization            Shared Company Name Normalizer
  Temporary jobs                   Job Queue Manager
  Resume generation                Resume Studio
  AI browser interaction           AI Connector
  PDF rendering                    PDF Renderer
  Local document persistence       Local File Management
  Submission detection             Submission Tracker
  Permanent Application creation   Application Workflow
  Submission history               Application Workflow
  Application display              Application Tracker UI
  Message routing                  Background Coordinator
  HTTP routing                     Authenticated API

## 5.3 Company Name Normalizer

**Type:** Shared domain utility, not a separate service.

Purpose: produce a deterministic comparison key from an employer name.

Used by: - Extension during job capture. - Backend during Application
persistence.

Rules: 1. Unicode NFKC normalization. 2. Lowercase. 3. Trim whitespace.
4. Normalize punctuation into spaces. 5. Collapse repeated whitespace.
6. Remove recognized legal suffixes from the end only. 7. Trim again.

Initial suffix list: - LLC - L.L.C. - Inc - Incorporated - Corp -
Corporation - Co - Company - Ltd - Limited - PLC - GmbH

Examples:

  Original                Normalized
  ----------------------- -------------
  Google LLC              `google`
  Google, Inc.            `google`
  GOOGLE                  `google`
  Microsoft Corporation   `microsoft`
  Microsoft Corp.         `microsoft`

Do not use fuzzy matching, substring matching, or automatic
parent/subsidiary merging. Google and Alphabet remain different
identities.

The original company name is preserved. The normalized key is internal
and is not added to public Job JSON.

Extension and backend implementations must produce identical results for
shared test cases. Backend normalization is authoritative.

## 5.4 Dependency rules

-   Candidate Profile Service does not depend on Resume Studio.
-   Application Workflow does not depend on Job Queue Manager.
-   Job Queue Manager does not access PostgreSQL.
-   AI Connector does not own resume structure.
-   Resume Studio does not implement provider-specific DOM logic.
-   Local File Management does not access PostgreSQL.
-   Submission adapters do not write Application records directly.
-   Application Tracker UI does not access database internals.

## 5.5 Failure isolation

A provider failure must not disable the other provider. A local folder
failure must not corrupt Candidate Profile. A submission detection
failure must not create an Application. A backend persistence failure
must retain the queue item.

Backend modules share one deployment in MVP; logical isolation does not
provide independent runtime fault isolation.

------------------------------------------------------------------------

# 6. Service Communication Architecture

## 6.1 Communication mechanisms

  Boundary                         Mechanism
  -------------------------------- ----------------------------
  Side Panel ↔ Background          Chrome extension messaging
  Background ↔ Content Scripts     Chrome extension messaging
  Extension modules                Typed internal interfaces
  Extension ↔ Backend              Authenticated HTTPS/JSON
  Backend modules                  Typed function interfaces
  Backend ↔ PostgreSQL             Controlled database access
  AI Connector ↔ Providers         Browser interaction
  Local File Manager ↔ IndexedDB   IndexedDB API
  Local File Manager ↔ Folders     File System Access API

## 6.2 Extension message envelope

Request:

``` json
{
  "protocolVersion": 1,
  "requestId": "uuid",
  "type": "profile.get",
  "payload": {}
}
```

Success response:

``` json
{
  "protocolVersion": 1,
  "requestId": "uuid",
  "success": true,
  "data": {},
  "error": null
}
```

Failure response:

``` json
{
  "protocolVersion": 1,
  "requestId": "uuid",
  "success": false,
  "data": null,
  "error": {
    "code": "PROFILE_NOT_FOUND",
    "message": "Candidate profile was not found."
  }
}
```

The request ID correlates messages; it is not an idempotency key.

## 6.3 Backend communication

All backend calls use the shared API Client.

Requirements: - Bearer authentication. - Versioned endpoints. - JSON
payloads. - Standard response/error envelopes. - Request correlation. -
Explicit retry rules.

## 6.4 Backend internal communication

Backend modules call published typed interfaces. No separate HTTP calls
or message broker are required between modules in the same deployment.

## 6.5 Local storage communication

IndexedDB operations are managed through defined storage interfaces.

Local folder operations are managed only by Local File Management.

The backend never reads or writes IndexedDB or candidate folders.

## 6.6 AI communication

Resume Studio calls AI Connector. AI Connector selects ChatGPT or
DeepSeek adapter and returns a common result.

Provider-specific logic must not leak into Resume Studio.

## 6.7 Retry and idempotency

-   Profile updates use expected revision.
-   Application confirmation uses a stable queue identifier.
-   AI prompts are not automatically resent when delivery is uncertain.
-   File retries verify whether the intended file already exists.
-   Queue deletion occurs only after backend acknowledgment.

## 6.8 Versioning

-   Extension messages: `protocolVersion`.
-   Public APIs: `/v1/`.
-   Candidate Profile and Resume Studio schemas: explicit compatibility
    decisions.
-   Breaking public changes require versioning.

## 6.9 Infrastructure exclusions

No message broker, distributed event bus, WebSocket infrastructure, or
independent service-to-service HTTP is required for MVP.

------------------------------------------------------------------------

# 7. JSON Data Contracts

## 7.1 Standards

  Property                Standard
  ----------------------- ---------------------------
  Format                  JSON
  Naming                  camelCase
  Identifiers             UUID where applicable
  Timestamps              ISO 8601 UTC
  Salary                  String, required
  Empty collections       `[]`
  Missing optional text   Existing v2.2 conventions
  API version             `/v1/`

`revision` tracks data changes. It is not a schema version.

## 7.2 Candidate Profile

**Owner:** Candidate Profile Service\
**Storage:** PostgreSQL + IndexedDB

Preserve the v2.2 canonical Profile structure:

``` json
{
  "profileName": "Default",
  "nameData": {
    "firstName": "Kevin",
    "lastName": "Allen",
    "preferredName": false
  },
  "addressData": {
    "line1": "",
    "city": "",
    "state": "",
    "postalCode": "",
    "country": ""
  },
  "contactData": {
    "phoneDeviceType": "",
    "phoneCountryCode": "",
    "phoneNumber": "",
    "email": ""
  },
  "jobData": [],
  "educationData": [],
  "languageData": [],
  "skillsData": [],
  "resumeData": {
    "resumeBase64": "",
    "fileName": "",
    "fileSize": 0,
    "dateUploaded": ""
  },
  "websiteData": {
    "websites": []
  },
  "employmentData": {
    "gender": "",
    "ethnicity": ""
  }
}
```

The persisted Profile record follows the v2.2 wrapper:

``` json
{
  "id": "profile-uuid",
  "profile": {},
  "studio": {},
  "revision": 1,
  "createdAt": "2026-12-20T10:00:00Z",
  "updatedAt": "2026-12-20T10:00:00Z"
}
```

The `studio` data is retained only for existing Resume Studio settings
that remain in MVP. Unused Autofill-specific settings are excluded.

### Repeatable employment record

``` json
{
  "id": "experience-uuid",
  "jobTitle": "Software Engineer",
  "company": "Example Inc.",
  "location": "Chicago, IL",
  "startDate": "2022-01",
  "endDate": "2024-06",
  "currentlyWorkHere": false,
  "description": "Original employment description."
}
```

### Repeatable education record

``` json
{
  "id": "education-uuid",
  "degreeName": "Bachelor of Science",
  "school": "Example University",
  "degree": "Bachelor's",
  "fieldOfStudy": "Computer Science",
  "currentlyAttending": false,
  "startDate": "2018-08",
  "endDate": "2022-05",
  "gpa": "3.8"
}
```

Multiple employment and education records are supported.

Other profile collections retain their v2.2 meanings and field names.
Projects and `primaryDocumentId` are excluded.

Profile identity and revision are backend-managed.

## 7.3 Job

**Owner:** Job Detail Extractor\
**Storage:** IndexedDB initially; embedded in Application after
confirmation.

``` json
{
  "company": "Google",
  "role": "Senior Software Engineer",
  "salary": "USD 140,000-190,000 per year",
  "sourceUrl": "https://www.jobright.ai/jobs/123",
  "applicationUrl": "https://boards.greenhouse.io/google/jobs/123",
  "description": "Full job description..."
}
```

Field meanings: - `company`: Employer name. - `role`: Job title. -
`salary`: Required string. - `sourceUrl`: Page where the extractor
operated, such as Jobright AI, HiringCafe or LinkedIn. -
`applicationUrl`: Actual employer application form URL. - `description`:
Extracted job description.

If salary is not published, the required property is an empty string. Do
not invent salary information.

Both URLs must be retained. They may be identical if the source page is
also the application form.

No location, employment type or external application reference is
required.

## 7.4 Job Queue Item

**Owner:** Job Queue Manager\
**Storage:** IndexedDB only.

``` json
{
  "id": "queue-uuid",
  "company": "Google",
  "role": "Senior Software Engineer",
  "salary": "USD 140,000-190,000 per year",
  "sourceUrl": "https://www.jobright.ai/jobs/123",
  "applicationUrl": "https://boards.greenhouse.io/google/jobs/123",
  "description": "Full job description...",
  "status": "Queued",
  "createdAt": "2026-12-20T10:00:00Z",
  "updatedAt": "2026-12-20T10:00:00Z"
}
```

Statuses: - `Queued` - `Generating` - `Ready` - `Failed` -
`Submission Pending`

The queue has no automatic expiration. Candidate may remove items
manually. After successful Application persistence acknowledgment, the
queue item is deleted.

The queue ID is local and is not a PostgreSQL foreign key.

## 7.5 Resume Studio output

**Owner:** Resume Studio

Preserve the exact approved six-field structure:

``` json
{
  "company": "<Company Name>",
  "title": "<Job Title>",
  "summary": "<Professional Summary Sentences>",
  "skills": [
    {
      "<Skill Category 1>": [
        "<Skill 1>",
        "<Skill 2>",
        "<Skill 3>"
      ]
    },
    {
      "<Skill Category 2>": [
        "<Skill 1>",
        "<Skill 2>",
        "<Skill 3>"
      ]
    }
  ],
  "experience": [
    {
      "title": "<Most Recent Title>",
      "company": "<Recent Company>",
      "sentences": [
        "<Sentence 1>",
        "<Sentence 2>",
        "<Sentence 3>"
      ]
    },
    {
      "title": "<Previous Title>",
      "company": "<Previous Company>",
      "sentences": [
        "<Sentence 1>",
        "<Sentence 2>",
        "<Sentence 3>"
      ]
    }
  ],
  "education": [
    {
      "degree": "<Degree and Major>"
    }
  ]
}
```

Rules: - Preserve exactly six top-level fields. - Skills use dynamic
category names. - Experience and education support multiple entries. -
No projects. - No database identifiers. - No additional metadata. -
ChatGPT and DeepSeek return the same structure.

## 7.6 AI generation request/result

Request:

``` json
{
  "provider": "chatgpt",
  "prompt": "Generate a tailored resume using the supplied candidate and job information..."
}
```

Supported providers: - `chatgpt` - `deepseek`

Successful result:

``` json
{
  "response": "{...generated Resume Studio JSON...}"
}
```

Resume Studio parses and validates the response against the approved
Resume Studio structure.

## 7.7 Application

**Owner:** Application Workflow\
**Storage:** PostgreSQL.

``` json
{
  "id": "application-uuid",
  "sourceQueueId": "queue-uuid",
  "company": "Google",
  "role": "Senior Software Engineer",
  "salary": "USD 140,000-190,000 per year",
  "sourceUrl": "https://www.jobright.ai/jobs/123",
  "applicationUrl": "https://boards.greenhouse.io/google/jobs/123",
  "description": "Full job description...",
  "status": "applied",
  "createdAt": "2026-12-20T10:30:00Z",
  "submissionConfirmation": {
    "provider": "greenhouse",
    "method": "success_message"
  }
}
```

The Application stores a permanent snapshot of the Job.

The only automatically recorded MVP status is `applied`.

`id` is generated by the backend. `sourceQueueId` is the stable local
queue identifier used for idempotency.

## 7.8 Submission confirmation

``` json
{
  "provider": "greenhouse",
  "method": "success_message"
}
```

Supported methods: - `provider_confirmation` - `confirmation_page` -
`success_message`

No external application reference is required.

A Submit click alone is insufficient confirmation.

## 7.9 Local document metadata

Each company folder has a `documents.json`:

``` json
{
  "resume": "Kevin Allen.pdf",
  "coverLetter": "Cover Letter.pdf"
}
```

`coverLetter` may be `null` when no cover letter was generated.

The file contains filenames only, not PDF contents.

## 7.10 Contract ownership

  -----------------------------------------------------------------------
  Contract                Owner                   Storage
  ----------------------- ----------------------- -----------------------
  Candidate Profile       Candidate Profile       PostgreSQL + IndexedDB
                          Service                 

  Job                     Job Detail Extractor    IndexedDB initially

  Queue Item              Job Queue Manager       IndexedDB

  Resume JSON             Resume Studio           Local workflow

  AI request/result       AI Connector            Local workflow

  Application             Application Workflow    PostgreSQL

  Submission confirmation Submission Tracker      PostgreSQL within
                                                  Application

  Document metadata       Local File Management   Local `documents.json`
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# 8. API Specifications

## 8.1 API architecture

One authenticated API deployment exposes `/v1/` routes.

Initial implementation: one Supabase Edge Function named `app-api`.

Transport: HTTPS. Format: JSON. Authentication: Bearer access token.

## 8.2 Endpoint inventory

  Method   Endpoint                             Purpose
  -------- ------------------------------------ -------------------------------------------------
  GET      `/v1/me`                             Retrieve authenticated user and account context
  GET      `/v1/profile`                        Retrieve Candidate Profile
  POST     `/v1/profile`                        Create Candidate Profile
  PUT      `/v1/profile`                        Update Candidate Profile
  POST     `/v1/applications/confirm`           Persist confirmed submission
  GET      `/v1/applications`                   List confirmed Applications
  GET      `/v1/applications/{applicationId}`   Retrieve one Application

No API endpoints are required for Job extraction, Job Queue, AI
generation, PDF rendering or local file operations.

A separate physical workspace table and workspace-initialize endpoint
are not required for MVP. The authenticated `user_id` establishes the
personal data scope.

## 8.3 Authentication

Protected requests include:

``` http
Authorization: Bearer <access_token>
Content-Type: application/json
```

The backend derives user ownership from the verified token.
Client-provided user IDs or workspace IDs are not trusted.

## 8.4 GET /v1/me

Returns the authenticated user's account context.

Example:

``` json
{
  "ok": true,
  "data": {
    "userId": "user-uuid",
    "accountStatus": "approved"
  }
}
```

## 8.5 GET /v1/profile

Returns the complete authorized Candidate Profile and revision.

If no profile exists, return `404 PROFILE_NOT_FOUND`.

## 8.6 POST /v1/profile

Creates the initial profile.

Request:

``` json
{
  "profile": {}
}
```

Backend generates the profile ID and initial revision.

A second creation attempt must not overwrite an existing profile.

## 8.7 PUT /v1/profile

Updates the complete profile using expected revision.

Request:

``` json
{
  "expectedRevision": 3,
  "profile": {}
}
```

On success, backend saves the profile, increments revision and returns
the updated record.

A stale revision returns `409 REVISION_CONFLICT`.

## 8.8 POST /v1/applications/confirm

Persists a confirmed submission.

Request:

``` json
{
  "sourceQueueId": "queue-uuid",
  "company": "Google",
  "role": "Senior Software Engineer",
  "salary": "USD 140,000-190,000 per year",
  "sourceUrl": "https://www.jobright.ai/jobs/123",
  "applicationUrl": "https://boards.greenhouse.io/google/jobs/123",
  "description": "Full job description...",
  "submissionConfirmation": {
    "provider": "greenhouse",
    "method": "success_message"
  }
}
```

Backend: 1. Verifies authentication and account access. 2. Validates the
request. 3. Generates `company_key` from `company`. 4. Checks whether
`sourceQueueId` has already been processed. 5. Checks the
one-application-per-company rule. 6. Persists Application and submission
event transactionally. 7. Returns the saved Application.

Idempotency: - First successful request: `201`. - Same queue ID and same
operation: return existing Application with `200`. - Same queue ID with
conflicting data: `409 IDEMPOTENCY_CONFLICT`. - Different queue ID for
an already-applied company: `409 DUPLICATE_COMPANY`.

The extension deletes the queue item only after receiving a successful
persisted Application response.

## 8.9 GET /v1/applications

Returns only the authenticated candidate's confirmed Applications,
newest first.

Pagination is not required for MVP.

## 8.10 GET /v1/applications/{applicationId}

Returns one Application if it belongs to the authenticated candidate.
Otherwise return not found/access denied without exposing another user's
record.

## 8.11 Standard responses

Success:

``` json
{
  "ok": true,
  "requestId": "request-uuid",
  "data": {}
}
```

Error:

``` json
{
  "ok": false,
  "requestId": "request-uuid",
  "error": {
    "code": "DUPLICATE_COMPANY",
    "message": "An application for this company already exists.",
    "retryable": false
  }
}
```

## 8.12 HTTP status codes

  Status   Meaning
  -------- -----------------------------------------------------
  200      Successful retrieval/update or idempotent replay
  201      Resource created
  400      Malformed request
  401      Missing/invalid authentication
  403      Access denied
  404      Resource not found
  409      Revision, idempotency or duplicate-company conflict
  422      Valid JSON but invalid business data
  500      Unexpected server error
  503      Temporary service/database failure

## 8.13 API retry rules

-   GET requests: safe to retry.
-   Profile creation: check existing profile after uncertain response.
-   Profile update: retry with the same expected revision and payload.
-   Application confirmation: retry using the same `sourceQueueId`.
-   Never assume a timeout means the backend transaction failed.

------------------------------------------------------------------------

# 9. Database Architecture & Relationships

## 9.1 Purpose

Preserve the v2.2 PostgreSQL structures wherever appropriate and adapt
their responsibilities to the v3 storage architecture.

PostgreSQL is authoritative for Candidate Profile and confirmed
Application data.

## 9.2 Existing v2.2 tables

  -----------------------------------------------------------------------
  Existing table                      v3 decision
  ----------------------------------- -----------------------------------
  `profiles`                          Keep

  `account_access`                    Keep

  `account_access_audit`              Keep

  `candidate_profiles`                Keep

  `job_records`                       Remove cloud queue responsibility;
                                      queue moves to IndexedDB

  `application_records`               Keep and refine

  `meeting_records`                   Exclude from MVP

  `resume_documents`                  Exclude from cloud persistence

  `document_assets`                   Exclude from cloud persistence

  `record_events`                     Keep and simplify

  `mutation_receipts`                 Not required for the simplified MVP
                                      flow

  `record_identity_aliases`           Not required

  `user_settings`                     Retain only settings used by MVP

  `account_sessions`                  Keep
  -----------------------------------------------------------------------

Existing private authorization helpers and account-session functions are
retained where applicable.

## 9.3 Ownership model

The authenticated `user_id` is the MVP ownership boundary.

A separate physical `workspaces` table is not required.

Identity / Workspace remains a logical service responsibility. Future
organization/team support may introduce explicit workspace tables.

## 9.4 Entity relationships

``` mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : has
    AUTH_USERS ||--|| ACCOUNT_ACCESS : has
    AUTH_USERS ||--o{ CANDIDATE_PROFILES : owns
    AUTH_USERS ||--o{ APPLICATION_RECORDS : owns
    CANDIDATE_PROFILES ||--o{ APPLICATION_RECORDS : associated_with
    CANDIDATE_PROFILES ||--o{ RECORD_EVENTS : owns
    APPLICATION_RECORDS ||--o{ RECORD_EVENTS : generates
    AUTH_USERS ||--o| ACCOUNT_SESSIONS : maintains
    AUTH_USERS ||--o| USER_SETTINGS : configures
```

IndexedDB and local folders are outside the PostgreSQL ERD.

## 9.5 profiles

Preserve the v2.2 table:

  Column           Type
  ---------------- ----------------------------------
  `id`             UUID, references `auth.users.id`
  `email`          TEXT
  `display_name`   TEXT
  `created_at`     TIMESTAMPTZ
  `updated_at`     TIMESTAMPTZ

Authentication credentials remain in Supabase Auth.

## 9.6 account_access

Preserve the v2.2 structure:

  Column          Type
  --------------- -------------
  `user_id`       UUID
  `role`          TEXT
  `status`        TEXT
  `reviewed_by`   UUID
  `reviewed_at`   TIMESTAMPTZ
  `created_at`    TIMESTAMPTZ

Roles: `user`, `admin`.

Statuses: `pending`, `approved`, `rejected`, `suspended`.

Only approved accounts can access protected application data.

## 9.7 account_access_audit

Preserve the existing immutable account access audit table and
administrative audit behavior.

Administrative changes record the actor, target, previous state, new
state and timestamp.

## 9.8 candidate_profiles

Preserve the existing v2.2 JSONB-based table:

  Column           Type
  ---------------- ------------------
  `id`             TEXT primary key
  `user_id`        UUID
  `display_name`   TEXT
  `profile_data`   JSONB
  `created_at`     TIMESTAMPTZ
  `updated_at`     TIMESTAMPTZ
  `revision`       BIGINT

`profile_data` stores the canonical Candidate Profile JSON.

Original resume information remains inside `resumeData`.

No separate experience, education or skills tables are required.

The existing `(user_id, id)` ownership-safe unique constraint is
retained. For the v3 one-profile-per-user MVP rule, add a unique
constraint on `user_id` after confirming existing data contains no
multiple profiles for a user.

Profile updates must compare expected revision and atomically increment
revision and `updated_at`.

## 9.9 application_records

Preserve the v2.2 Application table and adapt it for the v3 Job
snapshot.

### Required columns

  Column                      Type          Purpose
  --------------------------- ------------- ------------------------------------------
  `id`                        TEXT          Application ID
  `user_id`                   UUID          Owner
  `candidate_id`              TEXT          Candidate Profile
  `source_queue_id`           TEXT          Local queue identifier
  `company`                   TEXT          Original company display name
  `company_key`               TEXT          Backend-generated normalized company key
  `role`                      TEXT          Job title
  `description`               TEXT          Permanent job description snapshot
  `salary`                    TEXT          Salary string
  `url`                       TEXT          Source URL, retaining v2.2 column name
  `application_url`           TEXT          Employer application form URL
  `status`                    TEXT          Application status
  `submission_confirmation`   JSONB         Minimal confirmation
  `created_at`                TIMESTAMPTZ   Submission/recording time
  `updated_at`                TIMESTAMPTZ   Last update
  `deleted_at`                TIMESTAMPTZ   Existing soft-delete support
  `revision`                  BIGINT        Record revision

Retain existing submission operation fields if needed for compatibility.
The v3 `source_queue_id` is the stable idempotency identity for the
simplified workflow.

### Field mapping

  Public JSON                Database
  -------------------------- ---------------------------
  `sourceUrl`                `url`
  `applicationUrl`           `application_url`
  `sourceQueueId`            `source_queue_id`
  `submissionConfirmation`   `submission_confirmation`

The v3 Application must preserve the full Job snapshot, including
description. The existing v2.2 refinement removed description from
`application_records`; v3 must reintroduce it for the permanent
Application snapshot.

### Removed local-only fields

Do not store generated document contents in Application: - `resume` -
`cover_letter_raw` - `cover_letter_enabled`

Also exclude unused notes, conversation URL and unrelated extra data
from the minimal v3 contract.

### Company uniqueness

Backend generates `company_key`.

Required constraint:

``` sql
CREATE UNIQUE INDEX uq_application_user_company
ON public.application_records (user_id, company_key);
```

The migration must backfill keys and resolve existing duplicates before
creating the index.

This rule applies to all retained Application records, including
archived records, unless a future business decision changes it.

### Idempotency

``` sql
CREATE UNIQUE INDEX uq_application_user_source_queue
ON public.application_records (user_id, source_queue_id);
```

The local queue ID is not a foreign key because the queue is not stored
in PostgreSQL.

### Ownership

Retain the composite Candidate Profile ownership relationship using
`(user_id, candidate_id)`.

## 9.10 record_events

Preserve the v2.2 append-only event table.

  Column           Type
  ---------------- -------------
  `id`             UUID
  `user_id`        UUID
  `candidate_id`   TEXT
  `record_type`    TEXT
  `record_id`      TEXT
  `event_type`     TEXT
  `event_data`     JSONB
  `created_at`     TIMESTAMPTZ

MVP event: - `submission_confirmed`

Events are append-only. Queue and AI generation events remain local.

## 9.11 account_sessions

Preserve the private v2.2 session table:

  Column           Type
  ---------------- -------------
  `user_id`        UUID
  `session_id`     UUID
  `acquired_at`    TIMESTAMPTZ
  `last_seen_at`   TIMESTAMPTZ
  `expires_at`     TIMESTAMPTZ

Preserve: - `acquire_account_session()` -
`heartbeat_account_session()` - `release_account_session()` -
`private.has_active_session()`

The existing ten-minute lease and heartbeat renewal are retained unless
explicitly changed.

## 9.12 user_settings

Retain only existing settings needed by MVP. Local directory handles and
permissions remain in IndexedDB.

## 9.13 IndexedDB

Logical stores: - Candidate Profile cache. - Job Queue. - Pending
profile synchronization. - Recoverable workflow state. - Directory
handles and local file operation state.

IndexedDB is not a cloud database and is never accessed by backend
services.

## 9.14 Local file system

Generated documents remain in candidate-specific folders.

PostgreSQL contains no generated PDF binary or local folder handle.

## 9.15 Removed cloud tables

The following v2.2 responsibilities are excluded from the v3 MVP: -
`job_records`: queue moves to IndexedDB. - `meeting_records`: interview
management excluded. - `resume_documents`: generated documents local. -
`document_assets`: generated documents local. - `mutation_receipts`: not
required for the simplified MVP. - `record_identity_aliases`: not
required.

Existing tables should be removed only through reviewed migrations after
confirming no retained code or data depends on them.

## 9.16 Company Name Normalizer and database constraint

The backend generates `company_key` from original `company`.

The extension must not supply a trusted key.

The normalizer must be deterministic and shared through equivalent
extension/backend implementations.

The unique `(user_id, company_key)` constraint is the final
concurrency-safe duplicate guard.

## 9.17 RLS

Enable RLS on all user-owned public tables.

-   Candidate Profiles: owner-only access, with existing admin read
    policy.
-   Applications: owner-only reads; creation through controlled backend
    operation.
-   Record Events: owner reads; append through controlled operation.
-   Account access: existing protected policies.
-   Session records: private schema and controlled functions.

The database must enforce ownership; frontend filtering is not
sufficient.

## 9.18 Transactions

### Profile update

-   Verify owner.
-   Validate full profile.
-   Compare expected revision.
-   Update profile JSON.
-   Increment revision.
-   Update timestamp.
-   Commit.

### Application confirmation

-   Verify approved user and active session where required.
-   Validate request and evidence.
-   Generate company key.
-   Check source queue idempotency.
-   Check company uniqueness.
-   Insert Application.
-   Insert submission event.
-   Commit.
-   Return acknowledgment.

Queue deletion happens afterward in the extension.

------------------------------------------------------------------------

# 10. End-to-End Workflows

## 10.1 Sign-in and initialization

1.  Candidate signs in.
2.  Supabase Auth verifies credentials.
3.  Extension receives session.
4.  Backend verifies identity and account approval.
5.  Extension initializes account-scoped IndexedDB.
6.  Candidate Profile is retrieved from PostgreSQL and cached.
7.  Application Tracker retrieves confirmed Applications.

## 10.2 Candidate Profile synchronization

1.  Load IndexedDB profile cache.
2.  Retrieve latest cloud profile.
3.  Compare revisions.
4.  Preserve pending local edits.
5.  Candidate edits profile.
6.  Save local change and pending-sync state.
7.  Send full profile and expected revision.
8.  Backend validates and commits.
9.  Return new revision.
10. Update local cache and clear acknowledged pending state.

## 10.3 Job capture and temporary queue

Capture can start in either of two ways: - Click Add to Queue in the
extension. - Press a predefined keyboard shortcut configured through
Chrome extension commands.

Both triggers execute the same workflow.

1.  Candidate visits a job page.
2.  Trigger sends the active tab context to Background Coordinator.
3.  Job Detail Extractor selects a platform adapter.
4.  Adapter extracts company, role, salary, source URL, application URL
    and description.
5.  Job is normalized.
6.  Company Name Normalizer creates a comparison key.
7.  Extension checks cached/retrieved confirmed Applications for the
    same company.
8.  If already applied, block queue insertion and display Already
    Applied.
9.  Otherwise, check for an identical queued job using
    source/application URLs.
10. Save the Queue Item to IndexedDB.
11. Display the queued job.

If the backend cannot be reached, the extension must not claim that the
applied-company check is current. It may retain the captured job as
unverified, but the backend remains authoritative before Application
persistence.

Multiple unsubmitted jobs from the same company may exist in the queue.

## 10.4 Resume generation

1.  Candidate selects queued job.
2.  Resume Studio retrieves Job and Candidate Profile.
3.  Candidate selects ChatGPT or DeepSeek.
4.  AI Connector selects provider adapter.
5.  Adapter locates authenticated provider session.
6.  Prompt is prepared and send intent recorded.
7.  Prompt is submitted once.
8.  Adapter observes the response.
9.  Completed response is captured.
10. Resume Studio parses and validates exact Resume JSON.
11. Candidate reviews/edits output.
12. Approved result is retained for rendering.

## 10.5 PDF rendering and local storage

1.  Candidate approves resume.
2.  PDF Renderer combines Resume JSON with candidate identity/contact
    projection and selected template.
3.  Renderer creates PDF binary.
4.  Local File Management verifies folder permission.
5.  Company folder is created or located.
6.  Existing filename is checked.
7.  Candidate confirms overwrite if needed.
8.  PDF is written and verified.
9.  `documents.json` is updated.
10. Resume Studio reports saved result.

Cover letters use the same local storage service when generated through
the retained workflow.

## 10.6 Manual application submission

1.  Candidate selects Ready queue item.
2.  Candidate opens `applicationUrl`.
3.  Candidate manually completes form.
4.  Candidate manually clicks employer Submit.
5.  Submission Tracker observes page behavior.
6.  Platform adapter evaluates confirmation signals.
7.  If sufficient, standardized confirmation is produced.

No form filling or submission automation is performed.

## 10.7 Submission detection

Retain v2.2 methods: - Platform-specific success message. - Confirmation
URL. - Network response verification where supported. - Submit attempt
followed by validated navigation as a platform-specific fallback.

A button click alone is not confirmation. Each enabled ATS requires its
own validated confirmation conditions.

## 10.8 Application persistence

1.  Submission Tracker provides confirmation.
2.  Background Coordinator retrieves matching Queue Item.
3.  Extension sends the Application confirmation request using stable
    `sourceQueueId`.
4.  Backend authenticates and validates.
5.  Backend normalizes company.
6.  Backend checks idempotency and one-company restriction.
7.  PostgreSQL transaction inserts Application and submission event.
8.  Transaction commits.
9.  Backend returns persisted Application.
10. Extension receives acknowledgment.
11. Queue item is deleted from IndexedDB.
12. Application Tracker refreshes.

If the response is lost, the extension retries with the same queue ID.
The backend returns the existing Application.

## 10.9 Duplicate company detection

At job capture: - Normalize company. - Compare against confirmed
Application list. - Block queue insertion when a match exists.

At Application persistence: - Normalize company again on backend. -
Enforce database uniqueness. - Return `DUPLICATE_COMPANY` on conflict.

The backend check is authoritative.

## 10.10 Application Tracker refresh

1.  Candidate opens Application Tracker.
2.  Extension requests Applications.
3.  Backend verifies ownership.
4.  Application Workflow returns records newest first.
5.  UI displays company, role, salary, source URL, application URL,
    status and timestamp.

Only confirmed PostgreSQL records appear as submitted Applications.

## 10.11 Manual queue removal

1.  Candidate selects a queued job.
2.  Candidate chooses Remove.
3.  Queue Manager deletes it from IndexedDB.
4.  UI refreshes.

No backend request occurs. No Application is created.

## 10.12 Extension restart and recovery

Persist: - Profile cache and pending changes. - Queue items. - AI
generation operation state. - Pending submission operations. - Directory
handles.

After worker restart: 1. Reinitialize storage. 2. Restore account
context. 3. Load pending profile synchronization. 4. Load queue. 5.
Reconcile uncertain submission persistence. 6. Recheck folder permission
when needed. 7. Restore UI state.

Do not automatically resend uncertain AI prompts or delete uncertain
queue records.

## 10.13 Account switching

1.  Identify pending profile changes.
2.  Synchronize or preserve them safely.
3.  Isolate previous account's local state.
4.  Change authentication context.
5.  Resolve new account.
6.  Load new Candidate Profile and Applications.
7.  Use account-scoped queue and folder bindings.

Never mix queue records or folder handles across accounts.

------------------------------------------------------------------------

# 11. AI & External Integrations

## 11.1 Purpose

Preserve the working v2.2 AI, job extraction, submission detection and
supporting external integrations while adapting them to v3 boundaries.

## 11.2 AI providers

Supported: - ChatGPT at `https://chatgpt.com` - DeepSeek at
`https://chat.deepseek.com`

The candidate must have an authenticated browser session. Application
Tracker does not store provider passwords.

## 11.3 AI components

-   AI Connector.
-   Provider Selector.
-   ChatGPT Adapter.
-   DeepSeek Adapter.
-   AI Tab Manager.
-   Generation Monitor.
-   Response Capture.
-   Output Validator.
-   Prompt Library and Template Manager.

## 11.4 Provider tab management

Preserve v2.2 capabilities: - Register existing provider tabs. - Open
provider tabs. - Identify available tabs. - Reserve tabs for active
operations. - Associate conversation URLs. - Release reservations. -
Detect closed/disconnected tabs.

Parallel generation is optional for MVP.

## 11.5 ChatGPT adapter

Responsible for: - Composer detection. - Writable-composer
verification. - Existing generation-state detection. - Prompt
preparation. - Send-intent recording. - Message submission. -
User-message detection. - Assistant-response detection. - Completion
detection. - Response capture.

## 11.6 DeepSeek adapter

Responsible for: - Composer detection. - Provider loading and
generation-state checks. - Prompt preparation and submission. -
User-message detection. - Assistant-response monitoring. - Completed
response capture.

## 11.7 Prompt architecture

Preserve: - Prompt Library. - Prompt Template Manager. - Placeholder
replacement. - Generation Prompt Builder. - Provider adapters.

Prompt data comes from Candidate Profile, selected Job, user
instructions and output contract.

Only information necessary for the task is included. Sensitive voluntary
disclosures are not automatically sent.

## 11.8 Generation recovery

Preserve v2.2 persisted generation state and tab associations.

Recovery must distinguish: - Preparing. - Sending. - Submitted. -
Generating. - Validating. - Complete. - Failed/attention.

An uncertain prompt send must not automatically be repeated.

## 11.9 Job discovery integrations

Preserve v2.2 Job Detail Extractor, site adapters, page evidence
collection, URL normalization, application URL resolution and salary
extraction.

Example job sources: - Jobright AI. - HiringCafe. - LinkedIn. -
Indeed. - Glassdoor. - Wellfound. - ZipRecruiter. - Dice. - Supported
ATS job pages.

Enable and validate sources individually.

The extractor returns: - `company` - `role` - `salary` - `sourceUrl` -
`applicationUrl` - `description`

Source and application URLs must remain separate.

## 11.10 Employer ATS submission integrations

Use v2.2 Speedy Submission architecture: - Platform identification. -
Submission rules. - Platform adapters. - Confirmation evidence
collection. - Workday network observer. - Application recording
coordinator.

Retain the configured v2.2 detection approaches: - Success DOM
message. - Confirmation route. - Network-response verification where
supported. - Validated submit/departure fallback.

Workday finalization verification remains a stronger provider-specific
mechanism.

The v2.2 catalog contains 31 platform rules. V3 does not automatically
enable every platform. Initial support is selected and validated one by
one.

Each enabled ATS requires: - Platform ID. - Recognition rule. -
Confirmation method. - Acceptance condition. - Test fixture. - Failure
behavior.

No Autofill or automated submission integration is included.

## 11.11 Resume parsing

Preserve the existing external resume parsing capability only when the
candidate explicitly uploads a file and agrees to external processing.

Workflow: 1. Candidate selects PDF/DOCX. 2. Extension sends it to the
existing parser. 3. Parser returns structured profile data. 4. Candidate
reviews and corrects it. 5. Candidate Profile is saved to PostgreSQL. 6.
Original resume information remains in `resumeData`.

Disclose that the file is processed by an external service.

## 11.12 Address lookup

Retain existing address autocomplete/place lookup and postal-code lookup
only where used by Candidate Profile.

Candidate can enter address manually. External results must be reviewed
and must not overwrite newer manual edits.

## 11.13 Integration security

-   No provider passwords in extension code.
-   Use candidate's authenticated AI browser sessions.
-   Minimize AI prompt data.
-   Do not automatically send voluntary disclosures.
-   Disclose external resume parsing.
-   Minimize employer page evidence.
-   Validate all external responses.
-   External failures must not corrupt local/cloud records.

------------------------------------------------------------------------

# 12. Document & File Processing

## 12.1 Purpose

Preserve v2.2 Resume Studio, editor, templates, preview, offscreen PDF
rendering and export capabilities while changing generated-document
persistence to candidate-local folders.

## 12.2 Components

  Component               Responsibility
  ----------------------- ---------------------------------------
  Resume Studio           Resume content and editing
  AI Connector            Generated resume/cover-letter content
  PDF Renderer            PDF creation
  Document Preview        Preview
  Local File Management   Local persistence and retrieval

## 12.3 Resume Studio

Preserve: - Side Panel entry point. - Resume editor. - Template
selection. - Formatting controls. - Preview. - Export.

Resume Studio consumes Candidate Profile and Job information. It does
not create a second authoritative Candidate Profile.

## 12.4 Resume output

Preserve the exact six-field Resume JSON: - company - title - summary -
skills - experience - education

No database IDs or extra fields are added.

## 12.5 Cover letters

Preserve existing cover-letter generation and export behavior where
enabled.

Cover letters remain separate document content and are not added to
Resume JSON.

If disabled, no cover-letter PDF is created.

## 12.6 PDF rendering

PDF rendering occurs inside the extension through the retained offscreen
document/rendering mechanism.

Inputs: - Validated Resume JSON. - Candidate name and contact
projection. - Selected template. - Formatting settings. - Cover-letter
text when enabled.

Output: - Resume PDF. - Cover Letter PDF when enabled.

The backend does not render PDFs.

## 12.7 Local folder access

The candidate explicitly selects their Logs folder through a
browser-supported directory picker.

Local File Management: 1. Requests folder selection. 2. Verifies
read/write permission. 3. Stores directory handle in IndexedDB. 4.
Rechecks permission before use. 5. Creates/locates company folders. 6.
Writes and verifies PDFs. 7. Updates `documents.json`.

The backend never receives directory handles.

## 12.8 Folder structure

Each candidate has an independent Logs folder:

``` text
Logs/
├── Google/
│   ├── Cover Letter.pdf
│   ├── Kevin Allen.pdf
│   └── documents.json
├── Amazon/
│   ├── Cover Letter.pdf
│   ├── Kevin Allen.pdf
│   └── documents.json
└── Acme/
    ├── Cover Letter.pdf
    ├── Kevin Allen.pdf
    └── documents.json
```

One confirmed position per company is allowed in MVP, so no job-specific
subfolder is required.

Company folder names use the original display name, sanitized for
filesystem compatibility. Do not use `company_key` as the folder name.

## 12.9 Filenames

-   Resume: candidate full name + `.pdf`.
-   Cover letter: `Cover Letter.pdf`.

Existing files must not be silently overwritten. Candidate confirmation
or an explicitly approved overwrite action is required.

## 12.10 documents.json

``` json
{
  "resume": "Kevin Allen.pdf",
  "coverLetter": "Cover Letter.pdf"
}
```

If no cover letter exists:

``` json
{
  "resume": "Kevin Allen.pdf",
  "coverLetter": null
}
```

The metadata contains filenames only.

## 12.11 Document storage ownership

  -----------------------------------------------------------------------
  Data                                Storage
  ----------------------------------- -----------------------------------
  Original uploaded resume            Candidate Profile in PostgreSQL

  Original structured resume          Candidate Profile in PostgreSQL
  information                         

  Profile cache                       IndexedDB

  Generated Resume JSON               Local workflow

  Generated Cover Letter text         Local workflow

  Resume PDF                          Local Logs folder

  Cover Letter PDF                    Local Logs folder

  `documents.json`                    Local company folder

  Directory handles                   IndexedDB
  -----------------------------------------------------------------------

No generated document binaries are uploaded to PostgreSQL.

------------------------------------------------------------------------

# 13. Security & Reliability

## 13.1 Purpose

Preserve v2.2 authentication, account approval, RLS, session locking,
revision management and recovery mechanisms, simplified for the 3--10
candidate pilot.

## 13.2 Authentication

Preserve Supabase Auth.

Requirements: - Sign-in and session refresh. - Verify access tokens. -
Reject expired/invalid sessions. - Derive user identity server-side. -
Keep privileged credentials out of extension code.

## 13.3 Account access

Preserve `account_access`.

Roles: - `user` - `admin`

Statuses: - `pending` - `approved` - `rejected` - `suspended`

Only approved accounts can use protected application data.

Preserve the immutable account access audit mechanism.

No admin dashboard is required for MVP.

## 13.4 Row Level Security

RLS is mandatory on user-owned public tables.

-   Candidate Profile: owner access.
-   Applications: owner access.
-   Record Events: owner read and controlled append.
-   Account information: existing protected policies.
-   Session table: private schema and controlled functions.

Policies derive ownership from `auth.uid()`.

Frontend filtering is not authorization.

## 13.5 Single active account session

Preserve v2.2: - `private.account_sessions` -
`acquire_account_session()` - `heartbeat_account_session()` -
`release_account_session()` - `private.has_active_session()`

Existing ten-minute lease and heartbeat renewal remain unless explicitly
changed.

Session acquisition must be atomic. Expired sessions may be acquired by
a new session.

## 13.6 API security

-   Verify authentication.
-   Resolve owner server-side.
-   Validate all JSON.
-   Use parameterized operations.
-   Protect privileged functions.
-   Restrict function permissions.
-   Use explicit `search_path` for privileged PostgreSQL functions.
-   Return safe errors.
-   Do not trust client-provided user IDs or company keys.

The extension may contain the public Supabase key, never a service-role
key or database password.

## 13.7 Submission security

The v2.2 `confirm_job_submission` RPC is a reference, but its
queue-locking implementation must be adapted because v3 queue records
are local.

V3 confirmation: 1. Authenticate and verify approved account/session. 2.
Validate Job snapshot and confirmation metadata. 3. Generate company key
on backend. 4. Check source queue idempotency. 5. Check company
uniqueness. 6. Insert Application and event in one transaction. 7.
Return acknowledgment.

The backend must not attempt to read or lock a PostgreSQL queue row.

## 13.8 Candidate data protection

-   Candidate Profiles are owner-scoped.
-   IndexedDB caches are account-scoped.
-   Pending changes are preserved.
-   Revisions prevent silent overwrites.
-   Sensitive disclosures are not automatically sent to AI.
-   Profile contents are not written to diagnostic logs.
-   Third-party AI processing is disclosed to candidates.

## 13.9 Local file security

-   Candidate explicitly selects the folder.
-   Directory permissions are checked.
-   Handles remain in IndexedDB.
-   Filenames are sanitized.
-   Untrusted messages cannot supply arbitrary paths.
-   Existing files are not silently overwritten.
-   Failed writes do not report success.
-   Account switching isolates folder bindings.
-   Revoked permission does not delete documents.

## 13.10 Reliability

Retain: - Profile revision checking. - Application idempotency. -
IndexedDB queue persistence. - AI send-intent and recovery. - Local file
write verification. - Database transactions. - Basic error logging. -
Database backups.

## 13.11 Failure recovery

  -----------------------------------------------------------------------
  Failure                             Required behavior
  ----------------------------------- -----------------------------------
  Authentication expires              Reauthenticate

  Account not approved                Deny protected access

  Active session lost                 Reacquire or sign in

  PostgreSQL unavailable              Preserve local queue and pending
                                      profile changes

  Profile conflict                    Preserve local changes

  ChatGPT unavailable                 Allow DeepSeek

  DeepSeek unavailable                Allow ChatGPT

  AI delivery uncertain               Do not automatically resend

  PDF rendering fails                 Preserve approved content

  Folder permission revoked           Request reconnection

  File write fails                    Preserve source content

  Submission uncertain                Do not mark applied

  Application response lost           Retry same queue ID

  Background Worker restarts          Restore persisted state
  -----------------------------------------------------------------------

## 13.12 Logging

Log: - Backend request failures. - Authentication failures. - Profile
conflicts. - Application persistence failures. - AI generation
failures. - Submission detection failures. - Local export failures.

Do not log passwords, tokens, full Candidate Profile JSON, full resumes,
unnecessary prompts or document binaries.

## 13.13 Backup and recovery

Cloud backups cover PostgreSQL data.

Generated local PDFs are not backed up by the backend. Candidates remain
responsible for backing up their Logs folders.

Cloud database recovery and local document recovery are separate
responsibilities.

## 13.14 Excluded infrastructure

Not required for MVP: - Enterprise RBAC. - Multi-region failover. -
Distributed tracing. - Message brokers. - Complex service-to-service
authentication. - High-availability clusters. - Enterprise monitoring
platforms. - Advanced anomaly detection.

------------------------------------------------------------------------

# 14. Testing & Deployment Strategy

**Status: Reserved for manual design.**

This section will be developed one topic at a time with the product
owner.

No testing framework, CI pipeline, release procedure, deployment
checklist or acceptance criteria are finalized in this document.

------------------------------------------------------------------------

# Appendix A --- Consolidated MVP Decisions

  -----------------------------------------------------------------------
  Area                                Decision
  ----------------------------------- -----------------------------------
  User-facing product                 Chrome Extension only

  Initial users                       3--10 candidates

  Backend architecture                Modular monolith

  Initial API hosting                 Supabase Edge Functions

  Backend modules                     Identity, Candidate Profile,
                                      Application Workflow

  Database                            PostgreSQL

  Candidate Profile                   PostgreSQL + IndexedDB

  Job Queue                           IndexedDB only

  Confirmed Applications              PostgreSQL

  Permanent Job table                 None in MVP

  Generated documents                 Candidate-local folders

  AI providers                        ChatGPT and DeepSeek

  Job capture                         Add to Queue button or predefined
                                      shortcut

  Salary                              Required string

  Job source URL                      Required

  Application URL                     Required

  Application form filling            Manual

  Application submission              Manual

  Submission detection                Supported ATS platforms, enabled
                                      one by one

  Application limit                   One submitted position per company
                                      per candidate

  Company normalization               Shared deterministic utility

  Database duplicate protection       Unique `(user_id, company_key)`

  Queue expiration                    None

  Queue deletion                      Manual removal or successful
                                      Application persistence

  Cover letters                       Existing generation workflow, saved
                                      locally

  Interview management                Excluded

  Team management                     Excluded

  Cloud document storage              Excluded

  Message broker                      Excluded
  -----------------------------------------------------------------------

# Appendix B --- Architecture Decision Principles

1.  Business responsibilities and public contracts take precedence over
    framework choices.
2.  Preserve proven v2.2 behavior where it fits the new MVP.
3.  Do not create a separate microservice for a small shared utility.
4.  Do not duplicate authoritative data across services.
5.  PostgreSQL owns persistent candidate and application data.
6.  IndexedDB owns temporary local preparation and cache data.
7.  Local folders own generated document files.
8.  The extension owns browser and AI-provider interaction.
9.  The backend owns authorization and permanent Application
    persistence.
10. The database must enforce critical business constraints.
11. Service extraction must be justified by operational requirements,
    not by naming conventions.
12. MVP complexity must remain proportional to the pilot.

# Appendix C --- V2.2 Reference Areas

The following v2.2 source areas form the implementation reference for
the v3 redesign:

-   `docs/current-data-structure.ts`
-   `extension/src/modules/candidate-profile/profile-model.js`
-   `extension/src/modules/job-capture/`
-   `extension/src/modules/submission-tracking/`
-   `extension/src/services/apply/`
-   `extension/src/modules/document-generation/`
-   `extension/src/modules/resume-studio/`
-   `extension/src/services/records/`
-   `supabase/snippets-backup/0001_account_foundation.sql`
-   `supabase/snippets-backup/0007_candidate_profiles.sql`
-   `supabase/snippets-backup/0012_separate_queue_and_applications.sql`
-   `supabase/snippets-backup/0013_confirm_job_submission.sql`
-   `supabase/snippets-backup/0015_core_schema_refinement.sql`
-   `supabase/snippets-backup/0016_record_events.sql`
-   `supabase/snippets-backup/0019_account_session_lock.sql`
-   `supabase/snippets-backup/0020_enforce_single_account_session.sql`

These files are reference material, not instructions to copy the entire
v2.2 implementation unchanged. V3 must apply the ownership and workflow
changes documented above.
