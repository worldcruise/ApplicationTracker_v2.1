# Application Tracker 2.1.49 autofill engine investigation

This record describes the v2.1 implementation and its original file paths. See the [current runtime architecture](../runtime-architecture.md) for v2.2.

The Apply to Job button runs a rule-based form filler. A Chrome service worker binds a candidate and job to an employer tab. A content script in each eligible frame finds the questions, chooses values, writes through the employer’s controls, and scans the result. The review panel displays what that scan can verify. AI drafting and PDF dragging are separate actions with their own inputs and timing. [Workspace](../extension/ai-apply/src/autofill-workspace.mjs#L109) · [Service worker coordinator](../extension/studio/dock-apply-service.js#L140) · [Employer form engine](../extension/studio/dock-apply-form.js#L11)

**Three user-visible defects reproduced in this investigation.** A US eligibility setting answered a question about working in France. The candidate’s availability date populated past employment and education start dates. A disabled cover letter with retained text was written to an employer text box and attached to a file input. The first two answers passed the engine’s filled check. The third run ended in `ready` with no warnings. A green check establishes that a control contains an acceptable value. The choice of fact and the candidate’s document preferences need their own checks. [Profile mapping](../extension/studio/autofill-profile.js#L39) · [Two document passes](../extension/studio/dock-apply-service.js#L145) · [Completion rule](../extension/studio/dock-apply-service.js#L133)

Examined on November 19, 2026. The subject is the **2.1.49 working tree**. Git HEAD `867fe0a` identifies the earlier 2.1.44 commit. All 595 files in `extension/` matched their counterparts in `dist/autofill/` byte for byte during this investigation. The full suite passed 564 tests. A separate run of 16 directly relevant test files passed 149 tests. The additional probes below used local synthetic forms and in-memory records. Production tenant coverage and employer-side acceptance were outside those checks. [Release manifest](../extension/manifest.json#L98) · [Runtime build identity](../extension/ai-apply/src/build-info.js#L2)

## Reproduced findings

| User-visible behavior | Local fixture and observed result | Explanation |
| --- | --- | --- |
| **Work authorization can use the wrong country’s answer** | The profile had a United States address and `eligibilityUS=true`. For “Are you authorized to work in France?” the engine selected **Yes** and reported `filled=true`. The fixture supplied no French eligibility fact. | The rule excludes six named non-US countries or aliases, then accepts a US address as sufficient context. France falls through that exclusion. A finite list cannot establish which country a question asks about. [Eligibility branch](../extension/studio/autofill-profile.js#L49) |
| **History start dates can become availability dates** | Availability was `2027-02-15`, job start was `2019-05`, and education start was `2013-09`. Two text fields labeled “Start date” were inside separately identified work and education sections. Both received **2027-02-15** and both scanned as filled. | The generic `start date` branch returns availability before the mapper consults education and work dates. If availability is empty, that same early return can also prevent a saved history date from being considered. [Availability](../extension/studio/autofill-profile.js#L59) · [Education and work dates](../extension/studio/autofill-profile.js#L65) |
| **Turning off a saved cover letter can still allow automatic attachment** | A ready queue job had a current resume, retained letter text, and `coverLetterEnabled=false`. The local form had a letter text box and file input. Autofill requested a letter PDF, wrote the retained text, attached one file, and recorded zero submits. | The first pass honors the switch. The second pass requests a letter whenever a matching field remains empty. The saved-letter renderer reads retained text without checking the switch. The fixture exercised the records service and form filler with a stand-in for offscreen PDF bytes. The explicit drag path checks the switch separately. [First and second passes](../extension/studio/dock-apply-service.js#L145) · [Saved letter renderer](../extension/studio/saved-cover-letter.js#L3) · [Drag eligibility](../extension/ai-apply/src/job-readiness.mjs#L2) |
| **An invalid prefilled value can survive repeated Autofill** | A required email contained `invalid`, and the profile supplied a valid email. The ordinary fill preserved `invalid`. The scan reported `canAutofill=true` and `filled=false`. An explicit replacement in form review made the field valid. | The skip condition checks whether a value exists. The completion check also checks validity. These choices protect an applicant’s existing input and explain why clicking Autofill again can leave the same field outstanding. [Skip condition](../extension/studio/dock-apply-form.js#L81) · [Validity and field status](../extension/studio/dock-apply-form.js#L39) |

## From the side panel to the employer form

```mermaid
sequenceDiagram
    actor A as Applicant
    participant P as Apply to Job panel
    participant W as Extension worker
    participant F as Employer frame
    A->>P: Click Autofill
    P->>W: Inspect, then start or resume with review edits
    W->>F: Bind and scan
    F-->>W: Fields, current answers, options
    W->>F: Fill facts and available letter text
    F-->>W: Rescan and identify outstanding uploads
    opt A matching document is available
        W->>F: Attach documents and rescan
    end
    W-->>P: Fields, phase, warnings
    A->>F: Review and submit on employer page
    F-->>W: Submission evidence or validation errors
```

| Stage | What the code does | Main source |
| --- | --- | --- |
| Select context | The Apply picker shows ready, unapplied jobs with a usable saved resume. It matches the current URL or bound application session and preserves a manual selection on the same page. When no job is selected, an eligible employer tab and a candidate can supply a profile-only context. | [Job picker](../extension/ai-apply/src/apply-jobs.mjs#L30) · [Active tab and profile](../extension/ai-apply/src/autofill-workspace.mjs#L73) |
| Inspect | The panel reads state, can passively track a matching queued job, and inspects visible form review on refresh. `inspect` returns fields without writing. The panel refreshes about every two seconds while visible. The bound content script also observes changes independently. | [Panel inspection](../extension/ai-apply/src/autofill-workspace.mjs#L79) · [Passive page observer](../extension/studio/apply-lifecycle.js#L5) |
| Start or resume | A click waits for a pending refresh, rechecks submission state, inspects, and collects review edits. An existing run for the same context receives `resume` or `rescan`. Otherwise the panel requests `DOCK_APPLY_START` and identifies any run it intends to replace. | [Autofill click handler](../extension/ai-apply/src/autofill-workspace.mjs#L109) |
| Bind the tab and frames | The worker checks the browser window, tab, candidate, and application identity. It injects the packaged bridge into available frames, binds them, and creates a run snapshot. The bridge installs once per document. A field key combines the Chrome document ID, or frame ID fallback, with a page-local field ID. | [Worker frame routing](../extension/studio/dock-apply-service.js#L77) · [Bridge entry point](../src/dock-apply-content.js#L6) |
| Fill and rescan | The worker sends a fact-and-text pass, saves the result, identifies outstanding document fields, and performs a document pass when it has documents. Each frame returns a fresh scan. The worker merges fields and warnings for review. | [Fill orchestration](../extension/studio/dock-apply-service.js#L140) · [Per-frame request](../extension/studio/dock-apply-form.js#L61) |
| Continue the application | The applicant operates the employer’s Next and Submit controls. The extension observes intent, validation, navigation, and receipts. A new application step can refresh the review. Moving to a different recognized requisition can pause or reject a binding. | [Page lifecycle](../extension/studio/apply-lifecycle.js#L9) · [Application transitions](../extension/ai-apply/src/application-identity.mjs#L60) |

The editable employer-side entry point is `src/dock-apply-content.js`. The manifest loads its generated `extension/content-scripts/dock-apply.js` at `document_idle` in HTTP(S) frames, with matching blank frames enabled. The worker also injects that bundle on demand. The form logic lives in the imported `extension/studio/` modules. A second, narrowly scoped Workday script runs in the page’s main world at `document_start` to observe submission. The registration filler runs in the ordinary isolated bridge. [Manifest](../extension/manifest.json#L8) · [Bundle build](../scripts/build-apply-dock.mjs#L4) · [Content bridge](../src/dock-apply-content.js#L1)

## Field discovery and identity

`queryFormTree` recursively visits accessible open shadow roots. Captions come from ARIA labels and labeled elements, native label associations, wrapping labels, or a labeled shadow host exposing a single field. Placeholder, name, or ID supplies the last fallback. Uploads have a separate caption resolver that recognizes resume, CV, curriculum vitae, and cover-letter labels. A closed shadow root or a custom editor without a recognized native or ARIA control can leave a visible employer question absent from the review. [DOM traversal and caption resolution](../extension/studio/apply-form-dom.js#L5) · [Document captions](../extension/studio/apply-form-widgets.js#L17) · [Control selector](../extension/studio/dock-apply-form.js#L33)

```js
for(const node of root.querySelectorAll('*')) {
  if(node.matches(selector))found.push(node);
  if(node.shadowRoot)found.push(...queryFormTree(node.shadowRoot,selector));
}
```

The scanner filters ordinary hidden, disabled, read-only, password, and action controls, with specific allowances for visible combo proxies and labeled upload wrappers hiding a native input. It groups native radios by form, name, and root. It collapses supported checkbox sets, portalled search boxes, and custom list controls into one logical question where the markup identifies an owner. Required status can come from `required`, ARIA, the group, or an asterisk in the caption. [Control filtering and scan result](../extension/studio/dock-apply-form.js#L27) · [Widget grouping](../extension/studio/apply-choice-fields.js#L16)

The review receives a field ID, label, type, required and filled flags, current answer, and available options. Multiple selections can carry `answerValues`. An upload failure can carry `uploadError`. The generic `kind` heuristic labels selected narrative questions as `ai` and other questions as `fact`. It affects answer reuse scope. The user can also request an AI draft for an eligible fact field. `canAutofill` tests the profile mapper only, so an empty custom question can still receive an explicit edit or a reusable answer when that flag is false. [Field representation](../extension/studio/dock-apply-form.js#L41) · [AI selection eligibility](../extension/ai-apply/src/autofill-form-review.mjs#L3)

## How ordinary fields get their values

Once the worker has supplied a profile snapshot and reusable answers, the frame chooses the first nonempty value in this order. This excerpt is reformatted from the fill loop. [Value selection](../extension/studio/dock-apply-form.js#L95)

```js
const value =
  message.edits?.[key(node)] ||
  (/cover.?letter/i.test(label(node)) ? message.coverLetter?.text : '') ||
  profileFieldAnswer(node, profile, fieldLabel(node)) ||
  saved[`${type}:${normalize(fieldLabel(node)).toLowerCase()}`];
```

Here `saved` is keyed by field type and the space-normalized, lowercased question label. **An edit wins over the profile. A reusable custom answer loses to a matching, nonempty profile fact.** Before choosing a value, the engine ordinarily skips occupied fields. An explicit review edit must also be in `overwriteIds` to replace an existing value. An unchecked standalone checkbox requires an edit or saved answer. The review stores a nonempty edited value, so clearing the review editor removes that draft and does not instruct the employer page to erase a value. [Fill guards](../extension/studio/dock-apply-form.js#L72) · [Review editor](../extension/ai-apply/src/autofill-form-review.mjs#L24)

The mapper combines the caption, HTML autocomplete token, name, ID, automation ID, and ancestor context. It handles names, contact details, addresses, social links, phone formatting, work preferences, compensation expectations, saved disclosure answers, and indexed education and employment history. It has explicit exclusions for consent and open-ended narrative captions. It uses bracket indices or numbered section markers for repeated history blocks, falling back to the first saved entry. Two unnumbered sections can therefore resolve to the same history record. The engine operates on controls already present. Adding another employer history section remains a user action. [History indexing and formatting](../extension/studio/autofill-profile.js#L8) · [Mapping rules](../extension/studio/autofill-profile.js#L39)

The worker reads approved answers when **Reuse saved application answers** is on. Entries must match the stored candidate revision. Answers classified as `ai` can also be scoped to the job and its input revision. Candidate-defined question/answer pairs are merged over matching approved entries. With **Save answers for later applications** on, the ordinary fill path remembers filled, non-file, non-checkbox drafts. The implementation saves the draft string when the field is marked filled. A site that reformats a value can therefore display a different string from the one saved for reuse. [Answer retrieval and persistence](../extension/studio/dock-apply-service.js#L117) · [Preference defaults](../extension/studio/autofill-settings.js#L3)

## How the engine writes and verifies a field

A native text field uses the element prototype’s value setter, followed by bubbling `input` and `change` events. During a dropdown search the caller can defer `change` until selection. This lets a framework-managed control observe the edit. The scan checks the resulting value, native validity where applicable, and `aria-invalid`. A receipt from the employer’s server is a separate signal. [Value setter and validity](../extension/studio/dock-apply-form.js#L18)

```js
Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,value);
node.dispatchEvent(new win.Event('input',{bubbles:true,composed:true}));if(change)node.dispatchEvent(new win.Event('change',{bubbles:true,composed:true}));
```

| Control | Write and acceptance behavior |
| --- | --- |
| Native single select or radio | Match the option’s value or normalized caption, then set the native select or click the radio in its group. Matching can handle US state abbreviations, selected country aliases, month names, and degree variants. The native single-select path uses the first supported match. [Native setters](../extension/studio/dock-apply-form.js#L52) · [Choice normalization](../extension/studio/apply-form-widgets.js#L81) |
| Searchable combobox | Focus and open the widget, type into its search editor, locate the associated menu, and wait for a matching option. Multiple distinct matches leave the choice for review. After activation, poll for a committed value such as a selected chip, hidden backing value, ARIA selection, or supported closed-widget evidence. The controller detects an edit while searching and can reconnect to a uniquely identifiable replacement node. [Search and commit algorithm](../extension/studio/apply-form-widgets.js#L101) |
| School or street autocomplete | School fields get up to 40 search attempts at 60 ms each, compared with 25 for the usual single combobox. A plain school field can accept text when no menu appears and no combo is detected. Street fields have a separate fallback for a closed input with a street value. Both cases matter when interpreting a green check on a text-like widget. [Street value detection](../extension/studio/apply-form-widgets.js#L41) · [School fallback](../extension/studio/apply-form-widgets.js#L130) |
| Multiple select or grouped choices | Parse the requested option values, find enabled matches, and update the actual options or controls. The controller rereads selected values and checks cardinality and membership. The review can retain the selected values as a JSON array. [Selection and verification](../extension/studio/apply-choice-fields.js#L66) |
| File input | The automatic uploader identifies the document by field caption, checks the input’s accepted extensions or MIME types, creates a `File` and `DataTransfer`, assigns `files`, and fires input/change. Filename evidence can survive replacement of the native input when its wrapper still displays the expected name. A failed upload becomes a per-field error or warning. [Automatic attachment](../extension/studio/dock-apply-form.js#L86) · [Filename evidence](../extension/studio/dock-apply-form.js#L38) |

A fill pass yields between fields, rechecks the run, and discovers controls added by earlier writes. The frame visits at most 500 queued control nodes per pass. The worker also caps the merged review at 500 fields across all frames. These limits count different things. A complete-looking review on a very large form describes the tracked subset. A failed top-frame scan aborts binding. A failed child-frame scan can be omitted during binding or inspection. [Frame loop and reconnect](../extension/studio/dock-apply-form.js#L76) · [Worker merge](../extension/studio/dock-apply-service.js#L88)

**Observed traversal cost.** On flat synthetic forms with 20, 40, and 80 empty first-name fields, a single `fill` made 22, 42, and 82 top-level `document.querySelectorAll('*')` calls, respectively. Counting started after binding. All fields filled. Each such call traverses the tree, and open shadow roots add their own work. This explains why a busy page can cost more to fill than the number of target inputs suggests. The measurement counted queries in Happy DOM and gives no production latency estimate. [Full-tree query](../extension/studio/apply-form-dom.js#L5) · [Reconnect after each write](../extension/studio/dock-apply-form.js#L96)

## Workday and UltiPro registration

A normal unrestricted fill calls `fillRegistration` before the generic field loop. Passive inspection, binding, and the document-only pass do not read registration settings. The local setting `autofillAccount` contains `useProfileEmail`, `accountEmail`, and `accountPassword`. The settings page writes it to `chrome.storage.local`. The content bridge reads the account on demand after the page has been recognized. Password fields, including recognized revealed password inputs, are excluded from the ordinary field list, review, and AI question pipeline. [Settings](../extension/studio/autofill-settings.js#L10) · [Storage shape](../extension/studio/registration-account.js#L2) · [Content bridge](../src/dock-apply-content.js#L9)

| Gate | Workday | UltiPro |
| --- | --- | --- |
| Page recognition | HTTPS and a recognized Workday host. Searches for a visible create-account submit marker or verify-password input, then searches the enclosing controls. Includes a fallback for modal layouts without a semantic form. Recognized password-reset paths and reset controls are excluded. | HTTPS and a recognized `.ultipro.com` or `.ultipro.ca` host. Searches a `form#register_form` or a form whose action ends in `/Account/Register`. Controls are scoped to that form. |
| Controls | A visible email and primary password are required. A visible current-password autocomplete token disqualifies the scope. Confirmation inputs can be identified by known names, automation IDs, or the second of exactly two visible password controls. | The same input and confirmation logic runs inside the matched registration form. |
| Queued navigation | The job can transition to recognized login or account routes on the same origin and Workday career site. A login route alone does not qualify its fields for the credential writer. | The recognized account route must match the same origin, tenant, and job-board prefix as the saved listing. |

Provider and route recognition are separate checks. If fields appear in review but no password fills, the first questions are whether the account-creation marker is present, the form is recognized, and a registration password was saved. The account branch uses ordinary DOM queries in its scope. The generic open-shadow-root walker does not extend this registration detector. [Provider gates](../extension/studio/apply-registration.js#L16) · [Registration transitions](../extension/ai-apply/src/application-identity.mjs#L45)

```js
const editedEmail = emailEdit(fields.email);
fill('email', editedEmail || (account.useProfileEmail ? profileEmail : account.accountEmail), !!editedEmail);
if (fields?.confirmEmail) {
  const editedConfirm = emailEdit(fields.confirmEmail);
  fill('confirmEmail', editedConfirm || fields.email.value, !!editedConfirm);
}
fill('password', account.accountPassword);
if (fields?.confirmPassword) fill('confirmPassword', fields.password.value);
```

An explicit review edit can replace email. Otherwise an occupied email or password is preserved. Each successful write rescans the registration controls, so a framework can replace the confirmation input mid-fill. Empty confirmation fields copy what is actually in their primary field. With no saved password and an empty primary password, both password fields stay empty. Because the review intentionally omits passwords, its required-field count cannot establish registration completeness. The applicant still activates Create Account. [Registration writer](../extension/studio/apply-registration.js#L51) · [Packaged bridge and registration tests](../tests/registration-autofill.test.mjs#L39)

## Automatic documents and manual PDF dragging

**Automatic attachment.** The worker fills facts and available cover-letter text first. It waits to render a resume until an outstanding file input is labeled resume or CV. A prepared resume needs a saved snapshot whose input revision matches the current job. Otherwise the original uploaded profile resume can be used with its saved filename and format. A render failure after a current snapshot has been chosen issues a warning. The worker does not then retry with the original. Successful prepared renders are cached by job, input revision, resume version, and save time, with at most eight cached entries. A cover letter can be supplied as text alone when it lacks a current resume snapshot. The disabled-letter finding above occurs in this automatic path. [Prepared resume and cache](../extension/studio/dock-apply-service.js#L108) · [Document selection and fallback](../extension/studio/dock-apply-service.js#L157) · [Letter renderer](../extension/studio/saved-cover-letter.js#L3)

**Manual drag.** Dragging the resume or cover-letter handle captures the selected job and document kind. The drag data carries a short-lived token. On drop, the panel checks the extension sender, browser window, single claiming frame, candidate, job, and revision, and renders the selected PDF. A native upload field receives the PDF and fires input/change. A multiple-file input retains existing files. A recognized custom drop zone receives a file-bearing drop event. In that case the UI asks the user to check the upload because only the employer knows whether its custom handler accepted it. The user chooses the target field by where they drop. [Panel token and render](../extension/ai-apply/src/apply-resume-drag.mjs#L8) · [Target and attachment](../extension/studio/resume-drop.js#L34)

The helpers can make a saved cover letter eligible independently of a resume. In the 2.1.49 Apply picker, a ready job with a usable resume is a prerequisite to seeing either handle. This explains why a document-level test for a letter-only record can pass while the same record is absent from the visible job list. [Document eligibility](../extension/ai-apply/src/job-readiness.mjs#L2) · [Picker filter](../extension/ai-apply/src/apply-jobs.mjs#L32) · [Drag tests](../tests/resume-drag.test.mjs#L90)

## Review and AI drafting

The review stores drafts against context, field key, label, type, and multiplicity. Required unanswered eligible questions start selected for AI. Optional questions can be selected manually. File inputs, standalone checkboxes, consent-like labels, and already filled fields are excluded by the panel. The Autofill button sends `review.edits()` and fills available fields. The AI button sends `review.selected()`. Selecting one AI question does not limit ordinary Autofill to that question. [Review scope and selection](../extension/ai-apply/src/autofill-form-review.mjs#L3) · [Button payloads](../extension/ai-apply/src/autofill-workspace.mjs#L109)

AI drafting requires a saved job. The worker selects ChatGPT or DeepSeek using the configured provider, resolves the linked conversation or provider home, and sends the selected questions, choices, existing answer text, job data, and applicable writing instructions. The default assembly does not append a full resume or profile. Custom instruction placeholders can insert saved values. The reply is expected to contain a separate JSON object for each question, for example `{"question":"Preferred work arrangement","answer":"Remote"}`. Empty or “Needs my answer” replies remain unresolved. Option answers must match available, enabled choices. [Prompt assembly](../extension/studio/question-answer-chat.js#L10) · [Reply validation](../extension/studio/question-answer-chat.js#L24) · [Custom instructions](../extension/studio/apply-tools-service.js#L49)

A pending batch is associated with a window, job, provider, and question set. Polling retrieves its reply without sending it again. On return the panel reinspects the employer page, verifies the original context and field identity, and checks whether the employer answer or local draft changed. Accepted results populate review drafts. A later Autofill click performs the write. Profile-only filling still works when AI drafting is unavailable. [Batch ownership and timeout](../extension/studio/question-answer-chat.js#L87) · [Review acceptance](../extension/ai-apply/src/autofill-form-review.mjs#L61) · [Panel retrieval](../extension/ai-apply/src/autofill-workspace.mjs#L87)

## Run lifecycle and submission evidence

Each window has a current run with a UUID, epoch, candidate and input revisions, selected job, bound tab and frames, and a snapshot of the job and profile. The worker persists run and pending-submission state through Resume Studio’s extension-origin IndexedDB. User preferences and the separate registration account live in Chrome local storage. AI batches use Chrome session storage, and the panel keeps a reference to its batch in window session storage. Closing a window triggers cleanup of window-scoped run records. Approved answer entries have their own candidate-scoped storage key. [Run persistence](../extension/studio/dock-apply-service.js#L28) · [Studio storage](../extension/studio/storage.js#L3) · [Worker cleanup](../extension/service-worker.js#L86) · [AI session storage](../extension/studio/question-answer-chat.js#L87)

| Run phase | Meaning in this implementation |
| --- | --- |
| `filling` | A worker task binds or rescans the page, fills fields, and handles documents. Pause, cancel, or replacement changes the epoch so old work stops applying subsequent writes. Values already written stay on the page. |
| `questions` | At the end of a fill, required fields remain empty or no standard fields were found. Passive tracking and later page updates can also enter this phase. The name alone does not prove a failed fill. |
| `ready` | The latest completed fill saw at least one field and every tracked required field was marked filled. Optional gaps, omitted widgets, or an incorrect but valid answer can coexist with `ready`. |
| `paused`, `cancelled`, `error` | Interrupted active work can reopen paused. A resume or rescan refreshes candidate and job snapshots. A cancelled run is terminal. An error preserves a message for the panel and can allow a new scan. |
| `submission-pending`, `submitted` | A tracked submit intent starts a wait for confirmation. A new run can take over another tab while the worker keeps the earlier submission pending. Confirmation and recording preferences determine the record outcome. |

The completion expression is small enough to explain several surprising results. A single visible, valid email can satisfy a registration page’s tracked required fields while its password stays empty. A valid date can satisfy a history question even when it came from the wrong profile field. [Completion rule](../extension/studio/dock-apply-service.js#L133) · [Interruption and replacement](../extension/studio/dock-apply-service.js#L275)

```js
const required=run.fields.filter(field=>field.required&&!field.filled);
run.phase=run.fields.length&&!required.length?'ready':'questions';run.step='autofill';
```

**Bound-run tracking** observes trusted employer actions, validation events, form changes, and route changes. The worker checks the tab, document, run epoch, tracking token, and application transition. A submit intent creates a pending attempt. A changed receipt, appropriate confirmation route, or validated Workday completion can complete it. A native invalid event returns the run to questions. An empty form by itself provides no receipt. The recording path checks the saved candidate, job, and resume revisions and reuses a mutation ID when retrying. Profile-only runs force this run’s recording option off. [Page events](../extension/studio/dock-apply-service.js#L206) · [Revision-checked recording](../extension/studio/dock-apply-service.js#L176)

**Platform tracking** is independently installed by the content bridge. Its rule table has **31 submission observers**. This count describes platform-specific submission evidence and says nothing about how many platforms have dedicated field mappers. Examples include Lever’s thanks element, UltiPro’s `#ApplicationSubmitted` marker, Workday’s successful finalize response, and Greenhouse’s short departure window after a recognized submit. A departure is weaker evidence than a server response. The tracker can record a supported application with the global recording preference enabled even if the dock was closed or the fill used profile-only mode. Records are reconciled centrally to avoid a duplicate queue conversion. [Rule table](../extension/studio/speedy-submission-rules.js#L3) · [Platform event service](../extension/studio/speedy-submission-service.js#L31) · [Records reconciliation](../extension/studio/dock-records-service.js#L139)

For Workday specifically, the main-world observer watches an employer-initiated finalization request. The success check requires an HTTP 200 result, a nonempty response ID, and no error member. The worker correlates the observation with the pending attempt, page, application ID, and time window. Application filling, account creation, and recording a completed job application are three distinct operations. [Workday receipt validation](../extension/studio/workday-submission.js#L10) · [Authentication form classification](../extension/studio/apply-navigation.js#L40)

## Verification and diagnostic guide

| If the symptom is… | Inspect first | What distinguishes the cause |
| --- | --- | --- |
| A visible question is missing from review | The frame list, `controls()`, and caption/group ownership | Distinguish a frame that was omitted, a filtered input, and a widget deliberately collapsed into its parent question. [Worker scan](../extension/studio/dock-apply-service.js#L103) · [Control collection](../extension/studio/dock-apply-form.js#L33) |
| The right field gets the wrong value | `profileFieldAnswer` branch order, section index, and `review.edits()` | Compare the employer caption, semantic section, selected profile fact, and any explicit edit. A successful write cannot validate the meaning of that fact. [Mapper](../extension/studio/autofill-profile.js#L39) · [Value precedence](../extension/studio/dock-apply-form.js#L95) |
| A dropdown shows the search phrase but stays pending | The widget’s selected chip, backing input, ARIA state, and associated menu | A correct query can precede a missing, ambiguous, delayed, or rejected selection. A rescan shows what the engine considers committed. [Widget value](../extension/studio/apply-form-widgets.js#L49) · [Option commitment](../extension/studio/apply-form-widgets.js#L145) |
| Email fills but a registration password stays empty | Provider and form markers, saved account, and the fill path used | Ordinary contact email can fill through the generic mapper. Password filling proves a different branch ran. The review never displays its value. [Registration gates](../extension/studio/apply-registration.js#L16) · [Caller](../extension/studio/dock-apply-form.js#L70) |
| A PDF is absent or the wrong document is attached | Automatic field caption, saved revision and letter switch, or the manually chosen drop target | A queued snapshot, uploaded original, letter text, and dragged PDF have different eligibility and fallback rules. An input filename confirms local assignment. The employer may still reject the file later. [Automatic documents](../extension/studio/dock-apply-service.js#L157) · [Drop handler](../extension/studio/resume-drop.js#L56) |
| Filling worked but Applications has no entry | Pending submit intent, provider evidence, recording preference, and saved revisions | Filling, local form validity, and a recorded application are independent milestones. [Run recorder](../extension/studio/dock-apply-service.js#L176) · [Platform recorder](../extension/studio/speedy-submission-service.js#L31) |

The 149 focused tests cover the dock service and form, workspace and review UI, profile rules, registration, dropdown commits and grouping, Greenhouse-style widgets, both PDF drags, AI question transport and parsing, application lifecycle, and Workday and Speedy submission signals. The other tests in the 564-test full run cover the wider extension. The suite passed alongside the three reproduced defects, so the pass count cannot be used as evidence that those edge cases behave correctly. [Dock service tests](../tests/apply-dock.test.mjs) · [Registration tests](../tests/registration-autofill.test.mjs) · [Dropdown tests](../tests/dropdown-commit.test.mjs) · [Greenhouse fixtures](../tests/greenhouse-autofill.test.mjs) · [Lifecycle tests](../tests/application-lifecycle.test.mjs)

To repeat the checked-in suite from the repository root, run `npm.cmd test`. For the local probes above, the form entry points were `createApplyForm(document)`, `request({action:'bind',runId,profile})`, and `request({action:'fill',runId,profile})`. The disabled-letter probe used a ready record updated through `DOCK_RECORDS_MUTATE`, the real `DOCK_APPLY_START` flow, and a fixture offscreen renderer and upload sink. These observations establish which values the extension chose and attempted to attach. Live ATS markup, provider-side validation, and employer upload processing require separate evidence. [Form fixture](../tests/autofill-profile.test.mjs#L7) · [Run fixture](../tests/helpers/apply-dock-fixture.mjs#L7) · [Renderer boundary](../extension/studio/document-preview-renderer.js#L19)
