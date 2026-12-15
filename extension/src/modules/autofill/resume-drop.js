// Both documents use the existing drag protocol. The source panel owns the document kind.
export const DOCUMENT_DRAG_TYPE = 'application/x-application-tracker-resume';
export const DOCUMENT_DROP_MESSAGE = 'ai-apply.resume-drop';

const fileSelector = 'input[type="file"]';
const zoneSelector = '.drop-area,[data-dropzone],[ondrop],[class*="dropzone" i],[class*="drop-zone" i],[id*="dropzone" i],[data-testid*="dropzone" i],[data-automation-id*="file-upload" i]';

function dropTarget(event) {
  let dropZone;
  for (const node of event.composedPath()) {
    if (!node.matches || node.matches('form,body,html')) break;
    if (node.matches(fileSelector)) return {input:node};
    if (node.matches('input,textarea,select,[contenteditable="true"]')) return null;
    if (node.matches('label') && node.control?.matches(fileSelector)) return {input:node.control};
    const caption = (node.getAttribute('aria-label') || node.textContent || '').trim();
    const declaredZone = node.matches(zoneSelector);
    const zone = declaredZone || !dropZone && caption.length < 160 && /\bdrop\s+(?:your\s+|a\s+)?(?:files?|résumé|resume|cover\s+letter|cv|pdf)\b/i.test(caption);
    const field = zone || node.matches('label,.file-upload,.file-upload-container,.field,fieldset,[role="group"],[data-automation-id^="formField-"]');
    if (field) {
      const inputs = node.querySelectorAll(fileSelector);
      if (inputs.length === 1) return {input:inputs[0]};
      if (declaredZone && !inputs.length) return {zone:node};
      if (zone && !inputs.length) dropZone ??= node;
    }
    // Many ATS upload buttons wrap a hidden input in an otherwise unlabelled div.
    if (node.childElementCount <= 3 && !node.matches('section,main,article')) {
      const direct = node.querySelectorAll(':scope > input[type="file"]');
      if (direct.length === 1 && node.querySelectorAll('input,textarea,select').length === 1) return {input:direct[0]};
    }
  }
  return dropZone ? {zone:dropZone} : null;
}

function acceptsPDF(input) {
  if (input.matches(':disabled') || input.closest('[inert],[aria-disabled="true"]')) return false;
  return !input.accept.trim() || input.accept.toLowerCase().split(',').some(value =>
    ['.pdf','application/pdf','application/*','*/*'].includes(value.trim()));
}

export function connectDocumentDrop(document, send, trusted = event => event.isTrusted) {
  const win = document.defaultView;
  function handle(event) {
    const data = event.dataTransfer;
    if (!trusted(event) || !data || !Array.from(data.types).includes(DOCUMENT_DRAG_TYPE)) return;
    const target = dropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const accepted = !target.input || acceptsPDF(target.input);
    data.dropEffect = accepted ? 'copy' : 'none';
    if (!accepted || event.type !== 'drop') return;
    const token = data.getData(DOCUMENT_DRAG_TYPE);
    if (!token) return;
    void attach(target, token).catch(() => {});
  }
  async function attach({input, zone}, token) {
    const reply = await send({type:DOCUMENT_DROP_MESSAGE, token});
    if (!reply?.ok) return;
    try {
      if (!(input || zone).isConnected) throw Error('The upload field changed. Drag the document again.');
      const bytes = Uint8Array.from(win.atob(reply.base64), char => char.charCodeAt(0));
      const transfer = new win.DataTransfer();
      if (input?.multiple) for (const previous of input.files) transfer.items.add(previous);
      transfer.items.add(new win.File([bytes], reply.filename, {type:'application/pdf'}));
      if (input) {
        if (!acceptsPDF(input)) throw Error('This upload field no longer accepts PDFs.');
        input.files = transfer.files;
        input.dispatchEvent(new win.Event('input', {bubbles:true, composed:true}));
        input.dispatchEvent(new win.Event('change', {bubbles:true, composed:true}));
      } else {
        zone.dispatchEvent(new win.DragEvent('drop', {bubbles:true, composed:true, cancelable:true, dataTransfer:transfer}));
      }
      await send({type:DOCUMENT_DROP_MESSAGE, token, result:input ? 'attached' : 'dropped'});
    } catch {
      await send({type:DOCUMENT_DROP_MESSAGE, token, result:'failed'});
    }
  }
  for (const name of ['dragenter','dragover','drop']) document.addEventListener(name, handle, true);
  return () => {
    for (const name of ['dragenter','dragover','drop']) document.removeEventListener(name, handle, true);
  };
}
