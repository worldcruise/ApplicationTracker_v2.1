// The composer write and verified Send click follow Bulk Prompt Runner 0.1.23.
(() => {
  const buildId = globalThis.AiAgentBuild?.id;
  if (globalThis.AiAgentChatGPTSubmit && globalThis.AiAgentChatGPTSubmit.buildId === buildId) return;
  globalThis.AiAgentChatGPTSubmit?.dispose?.();
  const dom = globalThis.AiAgentChatGPTDOM;
  const normalize = text => text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const address = () => location.origin + location.pathname;
  const matches = (editor, expected) => normalize(dom.editorText(editor)) === expected;
  const fail = (code, message) => Object.assign(new Error(message), {code});
  let submitting = false;
  let leftover = null;

  function waitForComposer(signal, ready) {
    signal.throwIfAborted();
    if (ready?.()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let observer;
      const timer = setTimeout(finish, 100);
      function finish(error) {
        clearTimeout(timer);
        observer?.disconnect();
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      }
      const abort = () => finish(signal.reason);
      signal.addEventListener('abort', abort, {once: true});
      if (ready) {
        observer = new MutationObserver(() => {
          try { if (ready()) finish(); }
          catch (error) { finish(error); }
        });
        observer.observe(document.documentElement, {
          childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ['disabled', 'aria-disabled', 'data-disabled', 'data-testid', 'aria-label', 'hidden', 'aria-hidden',
            'inert', 'class', 'style', 'id', 'type', 'form', 'readonly', 'contenteditable'],
        });
      }
    });
  }

  function replaceText(editor, prompt, expected, method = 'native_insert') {
    const originalAddress = address();
    editor.focus({preventScroll: true});
    if (dom.composer() !== editor || address() !== originalAddress || !matches(editor, expected) ||
        dom.hasAttachments(editor) || (method !== 'paste' && !editor.contains(document.activeElement))) return;

    if (editor instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, prompt);
      editor.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true, data: prompt, inputType: 'insertText'}));
      return;
    }

    const selection = getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
    if (method === 'native_insert') {
      document.execCommand(prompt ? 'insertText' : 'delete', false, prompt);
      return;
    }

    let paragraphs;
    if (prompt.includes('\n')) {
      const wrapper = document.createElement('div');
      for (const line of prompt.split('\n')) {
        const paragraph = document.createElement('p');
        paragraph.style.whiteSpace = 'pre-wrap';
        if (line) paragraph.textContent = line;
        else paragraph.append(document.createElement('br'));
        wrapper.append(paragraph);
      }
      paragraphs = wrapper.innerHTML;
    }
    if (method === 'paragraphs') {
      document.execCommand('insertHTML', false, paragraphs);
    } else {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', prompt);
      if (paragraphs) clipboardData.setData('text/html', paragraphs);
      editor.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}));
    }
  }

  function trackDraftEdits(event) {
    if (event.isTrusted && dom.composer()?.contains(event.target)) leftover = null;
  }
  document.addEventListener('beforeinput', trackDraftEdits, true);

  function clearSubmittedDraft(run, posted) {
    if (leftover?.id !== run.id) return;
    const editor = dom.composer();
    if (!editor) return;
    const {expected, conversation} = leftover;
    if ((conversation && address() !== conversation) || dom.hasAttachments(editor) || !matches(editor, expected)) {
      leftover = null;
      return;
    }
    if (posted) {
      leftover = null;
      replaceText(editor, '', expected);
    }
  }

  async function send(run, {signal, authorize, replaceDraft = true, readBaseline}) {
    if (submitting) throw fail('generation_in_progress', 'ChatGPT already has a prompt being prepared in this tab.');
    const expected = normalize(run.prompt);
    const originalAddress = address();
    const initial = run.baseline ?? readBaseline();
    const payload = run.prompt.replace(/\r\n?/g, '\n');
    const methods = payload.includes('\n') ? ['native_insert', 'paragraphs', 'paste'] : ['native_insert', 'paste'];
    const started = Date.now();
    let deadline = started + 8000;
    let authorized = false;
    let inputChanged = false, writing = false;
    const onInput = event => {
      if (!writing && event.isTrusted && dom.composer()?.contains(event.target)) inputChanged = true;
    };
    let attempts = 0, method = 'existing_text', status = 'missing', dispatched = false;
    const diagnostics = (stage, code) => ({
      stage, code, version: '0.1.23', extensionVersion: globalThis.AiAgentBuild?.version,
      buildId: globalThis.AiAgentBuild?.id, elapsedMs: Date.now() - started,
      insertionMethod: method, expectedChars: expected.length, samples: attempts, dispatched,
      submissionMethod: 'click',
    });
    function checkPage() {
      signal.throwIfAborted();
      if (address() !== originalAddress || (run.url && originalAddress !== run.url) ||
          (run.usesExistingTab === false && location.pathname !== '/')) {
        throw fail('page_changed', 'The ChatGPT tab moved to a different conversation before Send.');
      }
      const gate = dom.accessGate();
      if (gate) throw fail('provider_access', gate === 'verification' ?
        'Complete browser verification in the ChatGPT tab, then use Resume.' : 'Sign in in the ChatGPT tab, then try again.');
      if (inputChanged) throw fail('existing_draft', 'The ChatGPT draft changed while preparing the prompt. Your edit was preserved.');
    }
    function checkTranscript() {
      const current = readBaseline();
      if ((run.usesExistingTab === false && (current.users || current.answers)) ||
          current.users !== initial.users || current.answers !== initial.answers ||
          (initial.lastUserKey && current.lastUserKey !== initial.lastUserKey) ||
          (initial.lastAnswerKey && current.lastAnswerKey !== initial.lastAnswerKey)) {
        throw fail('prompt_changed', 'The ChatGPT conversation changed before Send. Inspect the chat to continue.');
      }
    }
    function canSendDraft() {
      const editor = dom.composer();
      return Boolean(editor && dom.sendControl(editor).button && matches(editor, expected));
    }

    leftover = null;
    submitting = true;
    document.addEventListener('beforeinput', onInput, true);
    try {
      while (Date.now() < deadline) {
        checkPage();
        const editor = dom.composer();
        if (!editor || dom.busy(dom.main(editor), editor)) {
          status = editor ? 'busy' : 'no-composer';
          await waitForComposer(signal);
          continue;
        }
        if (dom.hasAttachments(editor)) throw fail('existing_attachment', 'Remove the attached files from the ChatGPT composer, then try again.');
        checkTranscript();
        const draft = normalize(dom.editorText(editor));
        if (draft !== expected && !attempts && !replaceDraft && dom.hasDraft(editor)) {
          throw fail('existing_draft', 'Your AI chat has an unsent draft. Send or clear it, then try again.');
        }
        if (authorize && !authorized) {
          // Save the send intent before writing the draft. The verified click
          // stays in the same page task as the final composer checks.
          const requestedAt = Date.now();
          await authorize();
          deadline += Date.now() - requestedAt;
          authorized = true;
          continue;
        }
        let ready = canSendDraft;
        if (draft !== expected) {
          // An enabled control can still belong to the old draft. Give the
          // controlled editor time to accept a replacement in that case.
          if (dom.sendControl(editor).button) ready = undefined;
          status = 'draft';
          if (editor instanceof HTMLTextAreaElement) {
            method = 'native_setter';
            attempts++;
          } else {
            method = methods[attempts++ % methods.length];
          }
          writing = true;
          try { replaceText(editor, payload, draft, method); }
          finally { writing = false; }
        } else {
          const send = dom.sendControl(editor);
          status = send.status;
          if (send.button) {
            leftover = {id: run.id, expected, conversation: location.pathname === '/' ? null : originalAddress};
            dispatched = true;
            send.button.click();
            return {diagnostics: diagnostics('complete', 'submitted')};
          }
        }
        await waitForComposer(signal, ready);
      }
      const problem = {
        'no-composer': ['editor_not_found', 'The ChatGPT composer did not become ready.'],
        busy: ['generation_in_progress', 'ChatGPT stayed busy before Send.'],
        draft: ['prompt_text_mismatch', 'The ChatGPT composer did not keep the complete prepared prompt.'],
        disabled: ['send_button_not_ready', 'ChatGPT kept Send disabled after the prompt was entered.'],
        missing: ['send_button_not_ready', 'The ChatGPT composer has no Send control.'],
        ambiguous: ['send_button_not_ready', 'The ChatGPT composer showed more than one enabled Send control.'],
      }[status];
      throw fail(problem[0], problem[1] + ' Open the ChatGPT tab to check it.');
    } catch (error) {
      error.diagnostics = diagnostics(dispatched ? 'submission' : 'send_button', error.code || 'adapter_error');
      throw error;
    } finally {
      document.removeEventListener('beforeinput', onInput, true);
      submitting = false;
    }
  }

  globalThis.AiAgentChatGPTSubmit = {
    buildId, send, clearSubmittedDraft,
    dispose() { document.removeEventListener('beforeinput', trackDraftEdits, true); },
  };
})();
