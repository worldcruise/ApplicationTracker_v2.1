// Bulk Prompt Runner's ChatGPT connection, using the tracker's persisted run.
(() => {
  if (window !== window.top || location.origin !== 'https://chatgpt.com') return;
  const buildId = globalThis.AiAgentBuild?.id;
  if (globalThis.AiAgentChatGPTRunner?.buildId === buildId && globalThis.AiAgentChatGPTRunner) return;
  globalThis.AiAgentChatGPTRunner?.dispose();
  const chat = globalThis.AiAgentChatGPTReply;
  let active = null;
  let disposed = false;
  const error = (code, message) => Object.assign(new Error(message), {code});

  async function request(message) {
    let timer;
    try {
      const reply = await Promise.race([
        chrome.runtime.sendMessage({...message, buildId}),
        new Promise((_, reject) => { timer = setTimeout(() => reject(error('connection', 'The extension did not respond.')), 8000); }),
      ]);
      if (!reply) throw error('connection', 'The extension connection was interrupted.');
      if (!reply.ok) throw error('generation-denied', reply.error || 'This ChatGPT tab no longer owns the run.');
      return reply.value;
    } catch (failure) {
      if (failure.code === 'generation-denied' || failure.code === 'connection') throw failure;
      throw error('connection', 'The extension connection was interrupted.');
    } finally { clearTimeout(timer); }
  }

  function stop(task) {
    task?.controller.abort(error('stopped', 'Tracking stopped.'));
    task?.wake?.();
  }

  function start(id) {
    if (disposed) return;
    if (active) {
      if (active.id !== id || active.controller.signal.aborted) {
        active.next = id;
        stop(active);
      } else {
        active.wake?.();
      }
      return;
    }
    const task = {id, actorId: crypto.randomUUID(), controller: new AbortController()};
    active = task;
    void track(task).finally(() => {
      if (active !== task) return;
      active = null;
      if (task.next) start(task.next);
    });
  }

  async function track(task) {
    const {id, actorId, controller} = task;
    const {signal} = controller;
    let run, observer, pulse, mutationTimer, diagnostics, lastDisconnect, frozenAt, paused = 0;
    let heartbeatPending = false, authorizedIntentAt;
    const elapsed = () => Date.now() - paused - (frozenAt == null ? 0 : Date.now() - frozenAt);
    const wake = () => task.wake?.();
    const pause = () => new Promise(resolve => {
      const timer = setTimeout(done, 250);
      function done() { clearTimeout(timer); task.wake = null; resolve(); }
      task.wake = done;
    });
    const freeze = () => { frozenAt ??= Date.now(); };
    const resume = () => {
      if (frozenAt != null) { paused += Date.now() - frozenAt; frozenAt = null; }
      wake();
    };
    const visibility = () => { if (!document.hidden) resume(); };

    function check() {
      signal.throwIfAborted();
      if (lastDisconnect != null && elapsed() - lastDisconnect >= 30000) {
        throw error('transport-disconnected', 'Reconnecting to the submitted ChatGPT conversation.');
      }
      if ((run.url && chat.conversation() !== run.url) ||
          (run.sendIntentAt && chat.isChatPage?.() === false && !chat.accessGate?.())) {
        throw error('navigated', 'The ChatGPT tab moved away from this job’s conversation. Return to it and use Resume.');
      }
    }

    async function emit(data, retry = data.kind !== 'authorize' && data.kind !== 'error' && data.kind !== 'heartbeat') {
      const event = {type: 'generation.chatgpt-event', id, actorId, data: {url: run?.url, ...data}};
      const deadline = elapsed() + 30000;
      for (;;) {
        if (data.kind !== 'error') signal.throwIfAborted();
        try {
          const result = await request(event);
          if (result?.stopped) { stop(task); signal.throwIfAborted(); }
          lastDisconnect = null;
          return result;
        } catch (failure) {
          if (failure.code !== 'connection') throw failure;
          lastDisconnect ??= elapsed();
          // An unacknowledged authorization may already be saved. Only an
          // observer can recover that attempt.
          if (!retry) throw failure;
          if (elapsed() >= deadline) throw error('transport-disconnected', 'Reconnecting to the submitted ChatGPT conversation.');
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
    }

    async function heartbeat() {
      if (heartbeatPending || signal.aborted) return;
      heartbeatPending = true;
      try { await emit({kind: 'heartbeat', diagnostics}); }
      catch (failure) { if (failure.code !== 'connection') controller.abort(failure); }
      finally { heartbeatPending = false; wake(); }
    }

    async function until(probe, timeout, message) {
      const deadline = elapsed() + timeout;
      for (;;) {
        check();
        const result = await probe();
        if (result) return result;
        if (elapsed() >= deadline) throw message();
        await pause();
      }
    }

    async function observed() {
      const url = chat.conversation();
      await emit({kind: 'observed', marker: 'DOCUMENT_RUN:' + run.id, url});
      run.sendIntentAt ||= Date.now();
      run.submittedAt ||= Date.now();
      run.sameSendDocument = true;
      run.url ||= url;
    }

    async function prepare() {
      let loginReported = false, freshEditor, readySince;
      const prepared = await until(async () => {
        if ((run.usesExistingTab || chat.conversation()) && chat.answer(run).user) return {posted: true};
        if (chat.accessGate?.() === 'verification') {
          throw error('provider_access', 'Complete browser verification in the ChatGPT tab, then use Resume.');
        }
        if (chat.login()) {
          if (!loginReported) { await emit({kind: 'phase', phase: 'waiting-login'}); loginReported = true; }
          return null;
        }
        const editor = chat.editor();
        const baseline = editor && !chat.busy() ? chat.baseline() : null;
        if (!baseline || (!run.usesExistingTab && (location.pathname !== '/' || baseline.users || baseline.answers))) {
          freshEditor = null;
          return null;
        }
        if (!run.usesExistingTab) {
          if (editor !== freshEditor) { freshEditor = editor; readySince = elapsed(); }
          if (elapsed() - readySince < 500) return null;
        }
        return {baseline};
      }, 180000, () => error('not-ready', 'The ChatGPT composer is still unavailable. Open its tab, then use Resume.'));

      const baseline = prepared.posted ? {users: 0, answers: 0} :
        run.usesExistingTab && run.outputFormat === 'combined-json' && run.baseline || prepared.baseline;
      if (prepared.posted && run.outputFormat === 'combined-json' && !run.baseline) await emit({kind: 'anchor', baseline});
      run.baseline = baseline;
      if (prepared.posted) { await observed(); return; }

      const submission = await chat.send(run, {
        signal,
        authorize: async () => {
          check();
          const permit = await emit({kind: 'authorize', baseline});
          if (!permit.granted) throw error('uncertain', 'Submission is already recorded. Resume will check the conversation.');
          authorizedIntentAt = run.sendIntentAt = permit.sendIntentAt;
          run.sameSendDocument = true;
          run.freshChatAtSend = !run.usesExistingTab;
        },
      });
      await emit({kind: 'phase', phase: 'submitted', diagnostics: submission.diagnostics});
      run.submittedAt = Date.now();
      run.clickConfirmed = true;
    }

    try {
      run = await request({type: 'generation.chatgpt-attach', id, actorId});
      if (run.done) return;
      signal.throwIfAborted();
      observer = new MutationObserver(() => {
        mutationTimer ??= setTimeout(() => { mutationTimer = null; wake(); }, 200);
      });
      observer.observe(document.documentElement, {childList: true, subtree: true, attributes: true, characterData: true});
      for (const type of ['input', 'change', 'popstate', 'online']) window.addEventListener(type, wake, true);
      document.addEventListener('freeze', freeze);
      document.addEventListener('resume', resume);
      document.addEventListener('visibilitychange', visibility);
      window.addEventListener('pageshow', resume);
      pulse = setInterval(() => { void heartbeat(); }, 10000);
      if (run.mode === 'prepare') await prepare();

      let generating = false, changedAt = elapsed(), previous;
      const result = await until(async () => {
        const gate = chat.accessGate?.();
        if (gate) throw error('provider_access', gate === 'verification' ?
          'Complete browser verification in the ChatGPT tab.' : 'Sign in to ChatGPT in its browser tab.');
        const answer = chat.answer(run);
        diagnostics = answer.diagnostics;
        if (answer.failure) throw error('provider-error', 'ChatGPT reported an error. Open the conversation, then use Resume.');
        chat.clearSubmittedDraft?.(run, Boolean((answer.user || answer.receiptMatched) && !answer.nextUser));
        const matched = Boolean(answer.user || answer.receiptMatched || answer.responseMatched);
        if (!run.submittedAt && matched) await observed();
        const url = chat.conversation();
        const assignedUrl = url && !run.url && (matched || run.clickConfirmed && run.sameSendDocument) ? url : null;
        const working = Boolean(answer.node || chat.busy(answer));
        if (run.submittedAt && (!generating && working || assignedUrl)) {
          const phase = generating || working ? 'generating' : 'submitted';
          await emit({kind: 'phase', phase, diagnostics, url: assignedUrl || run.url});
          run.url ||= assignedUrl;
          generating ||= working;
        }
        if (answer.raw !== previous) { previous = answer.raw; changedAt = elapsed(); }
        const bound = Boolean(run.url || run.sameSendDocument && matched);
        const settled = chat.settled?.(run, answer);
        diagnostics = {...diagnostics, conversationFound: Boolean(url), stableMs: elapsed() - changedAt,
          code: answer.complete && !bound ? 'waiting_for_conversation' :
            answer.complete && !settled ? 'waiting_for_stability' : diagnostics?.code};
        if (run.submittedAt && bound && settled) {
          if (!answer.raw.trim()) {
            const problem = {
              'empty-code-block': 'ChatGPT’s final code block was empty.',
              'missing-code-block': 'The finished reply did not include a final code block or standalone JSON.',
              'incomplete-code-block': 'ChatGPT only rendered part of the final code block.',
            }[answer.issue] || 'ChatGPT finished, but the final JSON could not be read.';
            throw error(answer.issue || 'unreadable-reply', problem + ' Inspect the reply, then use Fetch result again.');
          }
          check();
          return answer.raw;
        }
        return null;
      }, run.replyTimeoutMs ?? 15 * 60_000, () => error('reply-timeout',
        diagnostics?.code === 'prompt_not_found'
          ? 'The reply could not be matched to the submitted prompt. Expand the message in ChatGPT, then use Resume.'
          : 'ChatGPT’s final JSON could not be confirmed. Open Details or use Fetch result again to check the current reply.'));
      await emit({kind: 'result', raw: result, diagnostics});
    } catch (failure) {
      const unsentIntentAt = failure.diagnostics?.dispatched === false ? authorizedIntentAt : undefined;
      if (run && (failure.code !== 'stopped' || unsentIntentAt)) {
        try { await emit({kind: 'error', code: failure.code || 'page-error', message: failure.message,
          diagnostics: failure.diagnostics || diagnostics, unsentIntentAt}); }
        catch { /* The worker retains send intent for observation-only recovery. */ }
      }
    } finally {
      observer?.disconnect();
      clearTimeout(mutationTimer);
      clearInterval(pulse);
      chat.stopObserving?.();
      for (const type of ['input', 'change', 'popstate', 'online']) window.removeEventListener(type, wake, true);
      document.removeEventListener('freeze', freeze);
      document.removeEventListener('resume', resume);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', resume);
      wake();
    }
  }

  function onStop(message, sender) {
    if (sender.id === chrome.runtime.id && message?.type === 'generation.stop' && active?.id === message.id) stop(active);
  }
  chrome.runtime.onMessage.addListener(onStop);
  globalThis.AiAgentChatGPTRunner = {
    buildId, start,
    dispose() {
      disposed = true;
      stop(active);
      chrome.runtime.onMessage.removeListener(onStop);
    },
  };
})();
