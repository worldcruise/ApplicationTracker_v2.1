import {canDownloadSavedDocument} from '../job-queue/job-readiness.mjs';
import {renderStudioPDF} from '../document-delivery/studio-pdf.mjs';
import {applicationPDFFilename} from '../document-delivery/document-paths.js';
import {DOCUMENT_DRAG_TYPE, DOCUMENT_DROP_MESSAGE} from './resume-drop.js';

export function connectDocumentDrag({handles, selectedJob, runtime, windowId, report, renderPDF = renderStudioPDF}) {
  let drag;
  function start(event) {
    const job = selectedJob();
    const kind = event.currentTarget.dataset.dragDocument;
    if (!canDownloadSavedDocument(job, kind) || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    drag = {token:crypto.randomUUID(), job, kind, expires:Date.now() + 120_000};
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(DOCUMENT_DRAG_TYPE, drag.token);
  }
  function end() {
    // The target's runtime message can reach the panel just after native dragend.
    if (drag && !drag.owner) drag.expires = Math.min(drag.expires, Date.now() + 5000);
  }
  function receive(message, sender, reply) {
    if (message?.type !== DOCUMENT_DROP_MESSAGE || !drag || message.token !== drag.token ||
        sender.id !== runtime.id || !Number.isInteger(sender.tab?.windowId) || windowId && sender.tab.windowId !== windowId ||
        !/^https?:\/\//.test(sender.origin || sender.url || '') || Date.now() > drag.expires) return false;
    const current = drag, {job, kind} = current;
    const label = kind === 'cover-letter' ? 'Cover letter' : 'Resume';
    const name = label.toLowerCase();
    const owner = JSON.stringify([sender.tab.id, sender.documentId, sender.frameId]);
    if (message.result) {
      if (current.owner !== owner) return false;
      drag = null;
      const failed = message.result === 'failed';
      report(job, failed ? `The upload field changed. Drag the ${name} again or use Download.` :
        message.result === 'attached' ? `${label} attached to the upload field.` : `${label} dropped. Check the upload on the application page.`, failed);
      reply({ok:true});
      return false;
    }
    if (current.owner) return false;
    current.owner = owner;
    report(job, `Preparing ${name} PDF…`);
    void (async () => {
      if (!windowId && (await chrome.windows.getCurrent()).id !== sender.tab.windowId) throw Error(`Drop the ${name} in this browser window.`);
      const stillSelected = () => {
        const selected = selectedJob();
        return selected?.id === job.id && selected.canonicalRevision === job.canonicalRevision &&
          selected.input.candidateId === job.input.candidateId && canDownloadSavedDocument(selected,kind);
      };
      if (!stillSelected()) {
        throw Error(`The selected ${name} changed. Drag it again.`);
      }
      const result = {resume:job.resume};
      if (kind === 'cover-letter') result.coverLetter = job.coverLetter;
      const {base64} = await renderPDF({jobId:job.id, job, result}, kind);
      if (drag !== current || !stillSelected()) throw Error(`The selected ${name} changed. Drag it again.`);
      reply({ok:true, base64, filename:applicationPDFFilename(job.input.profile.name,kind)});
    })().catch(error => {
      if (drag === current) { drag = null; report(job, error.message, true); }
      reply({ok:false});
    });
    return true;
  }
  for (const handle of handles) {
    handle.addEventListener('dragstart', start);
    handle.addEventListener('dragend', end);
  }
  runtime.onMessage?.addListener(receive);
  return () => {
    drag = null;
    for (const handle of handles) {
      handle.removeEventListener('dragstart', start);
      handle.removeEventListener('dragend', end);
    }
    runtime.onMessage?.removeListener(receive);
  };
}
