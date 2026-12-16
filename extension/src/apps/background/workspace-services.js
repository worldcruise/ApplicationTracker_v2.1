import { createApplicationRepository } from '../../services/records/application-repository.js';
import { createDockRecordsService, DOCK_RECORD_OPERATIONS, JOBRIGHT_RECORD_OPERATIONS } from '../../services/records/dock-records-service.js';
import { configureMeetingWorkflow } from '../../services/records/meeting-workflow-service.js';
import { configureDockApplyLifecycle, createDockApplyService, DOCK_APPLY_OPERATIONS } from '../../services/apply/dock-apply-service.js';
import { createSingleProfileService, PROFILE_OPERATIONS } from '../../services/profile/single-profile-service.js';
import { isNativeDockSender } from '../../platform/chrome/settings-access.js';
import { isSubmittedPreviewSender } from '../../platform/chrome/reference-dashboard-access.js';
import { withRequestDeadline } from '../../platform/chrome/request-deadline.js';

const previewOperations = new Set(['DOCK_RECORDS_STATE', 'DOCK_RECORDS_DOCUMENT_PREVIEW']);

export function configureWorkspaceServices({ browser, storage, profiles, drafts, prompts, documents, readCloudRecords }) {
  const { parseResume, renderResume, renderSnapshot, ...recordDocuments } = documents;
  const applicationRepository = createApplicationRepository(browser.storage.local);
  const records = createDockRecordsService({
    ...recordDocuments, browser, storage, profiles, drafts, prompts, applicationRepository,
    readCloudRecords: readCloudRecords && (() => withRequestDeadline(readCloudRecords(), 7500,
      'Supabase did not respond while checking for duplicate companies.')),
  });
  const profile = createSingleProfileService({ profiles, parseResume, renderResume });
  let apply;
  function getApply() {
    apply ??= createDockApplyService({ browser, storage, profiles, records, renderSnapshot, parseResume });
    return apply;
  }

  configureMeetingWorkflow(browser, applicationRepository);
  configureDockApplyLifecycle({ browser, storage, closeWindow: windowId => getApply().closeWindow(windowId) });

  function handler(operation, sender, { trustedWorkspace = false, studioPreview = false } = {}) {
    if (PROFILE_OPERATIONS.has(operation) && isNativeDockSender(sender, browser)) {
      return payload => profile.handle(operation, payload);
    }
    const nativeDock = isNativeDockSender(sender, browser);
    const dock = trustedWorkspace || nativeDock;
    if (nativeDock && JOBRIGHT_RECORD_OPERATIONS.includes(operation)) {
      return payload => records.handle(operation, payload, sender);
    }
    if (DOCK_RECORD_OPERATIONS.includes(operation)) {
      const preview = previewOperations.has(operation) && (studioPreview || isSubmittedPreviewSender(sender, browser));
      if (dock || preview) return async payload => {
        const state = await records.handle(operation, payload, sender);
        if (operation !== 'DOCK_RECORDS_STATE' || payload.includeCloud !== true || !nativeDock || !readCloudRecords) return state;
        try {
          const cloud = await withRequestDeadline(readCloudRecords({ refresh: payload.refreshCloud === true }), 7500,
            'Supabase did not respond. Refresh to try again.');
          return cloud ? {
            ...state, applications: [...state.applications, ...cloud.applications], jobs: [...state.jobs, ...cloud.jobs],
            cloudMeetingSources: cloud.meetingSources,
          } : state;
        } catch (error) {
          return { ...state, cloudError: error.message };
        }
      };
    }
    if (dock && DOCK_APPLY_OPERATIONS.includes(operation)) {
      return payload => getApply().handle(operation, payload, sender);
    }
    if (dock && operation === 'DASHBOARD_STATE') {
      return async () => ({ candidate: await profiles.bootstrap() });
    }
    return null;
  }

  return { records, handler };
}
