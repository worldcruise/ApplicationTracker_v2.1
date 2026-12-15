(() => {
  const buildId = globalThis.AiAgentBuild?.id;
  if (globalThis.AiAgentChatGPTReply && globalThis.AiAgentChatGPTReply.buildId === buildId) return;
  globalThis.AiAgentChatGPTReply?.stopObserving?.();
  const format = globalThis.AiAgentReplyFormat;
  const page = globalThis.AiAgentChatGPTDOM;
  const submission = globalThis.AiAgentChatGPTSubmit;
  const temporary = () => /\/c\/local-chatgpt(?:(?:-|:|%3a)[\w-]+)?\/?$/i.test(location.pathname);
  const conversation = () => /^\/(?:g\/[\w-]+\/)?c\/[\w-]+\/?$/.test(location.pathname) &&
    !temporary() ? location.origin + location.pathname : null;
  let observation = null;

  function turnKey(message) {
    const id = page.messageId(message);
    if (id) return 'message:' + id;
    for (const key of ['data-turn-id', 'data-turn-key', 'data-testid', 'id', 'data-content-search-turn-key', 'data-chatgpt-search-turn-key']) {
      const value = message.turn.getAttribute(key);
      if (value) return key + ':' + value;
    }
    return null;
  }

  function baseline() {
    const {users, answers} = page.transcript();
    const lastUserKey = users.length && turnKey(users.at(-1));
    const lastAnswerKey = answers.length && turnKey(answers.at(-1));
    return {users: users.length, answers: answers.length, ...lastUserKey ? {lastUserKey} : {}, ...lastAnswerKey ? {lastAnswerKey} : {}};
  }

  const looksLikeJSON = text => /^\s*(?:\x60{3}(?:json)?\s*)?[{[]/i.test(text);

  function rawReply(reply, outputFormat) {
    const {blocks, text} = page.readReply(reply, null, true);
    const questionBatch = outputFormat === 'question-answer-objects';
    const block = blocks.at(-1);
    const raw = blocks.length
      ? questionBatch
        ? blocks.every(item => typeof item.text === 'string') ? blocks.map(item => item.text).join('\n\n') : ''
        : block.text ?? ''
      : outputFormat !== 'json-code-block' && (outputFormat !== 'combined-json' || looksLikeJSON(text)) ? text.trim() : '';
    const replyContent = Boolean(blocks.length || text.trim());
    const issue = raw.trim() ? null : block
      ? typeof block.text === 'string' ? 'empty-code-block' : 'incomplete-code-block'
      : replyContent ? 'missing-code-block' : 'unreadable-reply';
    return {reply, raw, replyContent, issue, codeBlocks: blocks.length};
  }

  function activity({root = page.main(), editor, selected, nextUser, completionControl, responseMatched} = {}) {
    if (!nextUser && page.stopButton(editor)) return 'stop-control';
    const signals = page.replyActivity(root, {answer: selected, localOnly: Boolean(nextUser), completionControl, responseMatched});
    if (signals.includes('Busy flag') || signals.includes('Progress bar')) return 'loading';
    return signals.length ? 'streaming' : 'none';
  }

  function matchesPreview(turn, run) {
    const text = page.userText(turn);
    if (!page.hasCollapsedPrompt(turn) && !/(?:…|\.{3})\s*$/.test(text)) return false;
    const preview = format.normal(text.replace(/\s*(?:(?:show|see|read) more|expand (?:message|prompt))\s*$/i, '')
      .replace(/\s*(?:…|\.{3})\s*$/, '')).replace(/\s+/g, '');
    return preview.length >= 32 && format.normal(run.prompt).replace(/\s+/g, '').startsWith(preview);
  }

  function answer(run) {
    const editor = page.composer();
    const root = page.main(editor);
    const {users, answers} = page.transcript(root);
    const matches = (turn, prompt = run.prompt) => format.matchesUserPrompt(page.userText(turn), {...run, prompt});
    const anchor = run.baseline?.lastUserKey && users.find(turn => turnKey(turn) === run.baseline.lastUserKey);
    const afterBaseline = (turn, index) => anchor ? page.follows(anchor.start, turn.start) : index >= (run.baseline?.users || 0);
    const newUsers = users.filter(afterBaseline);
    let posted = users.findLast((turn, index) => matches(turn) && (run.outputFormat !== 'combined-json' || afterBaseline(turn, index)));
    if (!posted && run.clickConfirmed && run.outputFormat === 'combined-json' && run.baseline) {
      // The runner compared the whole prompt before clicking Send. Accept a
      // collapsed prefix only for the single user turn added after that baseline.
      if (newUsers.length === 1 && matchesPreview(newUsers[0], run)) posted = newUsers[0];
    }
    const finalBlock = ['combined-json', 'json-code-block'].includes(run.outputFormat);
    const latest = run.outputFormat === 'combined-json' && run.captureMode === 'latest-json';
    let replies = answers;
    let receiptMatched = false;
    if (!posted && finalBlock && run.clickConfirmed && run.baseline) {
      // Bulk Prompt Runner 0.1.23 can see the new assistant turn before the
      // posted prompt is rendered. Use the verified send and pre-send history
      // in this assigned chat. A fresh chat can render extra user markup with
      // its first prompt. A linked chat must keep a different prompt out of scope.
      const previous = run.baseline.lastAnswerKey && answers.find(turn => turnKey(turn) === run.baseline.lastAnswerKey);
      const added = previous ? answers.filter(turn => page.follows(previous.start, turn.start)) : answers.slice(run.baseline.answers);
      if (added.length) {
        const freshChat = run.freshChatAtSend && run.baseline.users === 0 && run.baseline.answers === 0;
        const precedingUsers = newUsers.filter(turn => page.follows(turn.start, added[0].start)).length;
        if (precedingUsers <= (freshChat ? 1 : 0)) {
          receiptMatched = true;
          replies = added;
        }
      }
    }
    const replyStart = posted?.start || (receiptMatched ? replies[0]?.start : null);
    const nextUser = replyStart && users.find(turn => page.follows(replyStart, turn.start) &&
      (!latest || (run.captureBoundaries || []).some(prompt => matches(turn, prompt))));
    const candidates = replies.filter(turn => (!posted || page.follows(posted.start, turn.start)) &&
      (!nextUser || page.follows(turn.start, nextUser.start)));

    // Regular capture takes the latest reply to this prompt. Refetch can look
    // across the job's follow-ups for the most recent JSON.
    function selectReply() {
      let fallback = null;
      for (const turn of candidates.toReversed()) {
        const captured = rawReply(turn, run.outputFormat);
        if (!posted && !receiptMatched) {
          if (run.outputFormat !== 'combined-json' && run.outputFormat !== 'question-answer-objects' &&
              format.completedJSON(captured.raw, run)) return captured;
          continue;
        }
        if (!latest || captured.codeBlocks || looksLikeJSON(captured.raw)) return captured;
        fallback ||= captured;
      }
      return fallback;
    }

    const captured = selectReply();
    const selected = captured?.reply;
    const raw = captured?.raw || '';
    const responseMatched = Boolean(selected && (run.outputFormat === 'question-answer-objects' ?
      format.completedAnswerObjects(raw, run) : format.completedJSON(raw, run)));
    const completionControl = Boolean(selected && page.hasEndActions(selected));
    const busyReason = activity({root, editor, selected, nextUser, completionControl, responseMatched});
    const generationActive = busyReason !== 'none';
    const idleReply = finalBlock && captured?.replyContent;
    const complete = Boolean(!generationActive && (completionControl || idleReply || responseMatched));
    const failure = !generationActive && !nextUser ? page.failureMessage(root) : null;
    const diagnostics = {
      stage: 'capture',
      code: generationActive ? 'waiting_for_idle' : !selected ? (posted || run.clickConfirmed ? 'reply_not_found' : 'prompt_not_found') :
        !raw.trim() ? 'code_block_missing' : complete ? 'reply_ready' : 'waiting_for_completion',
      version: '0.1.23', extensionVersion: globalThis.AiAgentBuild?.version, buildId: globalThis.AiAgentBuild?.id,
      assistantCandidates: answers.length, boundedCandidates: candidates.length, codeBlocks: captured?.codeBlocks || 0,
      replyChars: raw.length, userMatched: Boolean(posted), receiptMatched: receiptMatched && Boolean(selected),
      responseMatched, generationActive, completionControl, busyReason,
      completionBasis: completionControl ? 'response-controls' : idleReply ? 'idle-reply' : responseMatched ? 'matching-json' : 'none',
      captureMode: latest ? 'latest-json' : 'original-reply',
    };
    return {user: posted?.start, node: selected?.start || null, turn: selected?.turn, end: selected?.end,
      nextUser, raw, responseMatched, receiptMatched: receiptMatched && Boolean(selected), complete,
      issue: captured?.issue, failure, diagnostics};
  }

  function stopObserving() {
    observation?.observer.disconnect();
    observation = null;
  }

  function settled(run, reply) {
    if (!reply.complete || reply.failure) {
      stopObserving();
      return false;
    }
    const url = location.pathname;
    if (observation?.id !== run.id || observation.url !== url || observation.node !== reply.node ||
        observation.turn !== reply.turn || observation.end !== reply.end || observation.raw !== reply.raw) {
      stopObserving();
      const current = {id: run.id, url, node: reply.node, turn: reply.turn, end: reply.end, raw: reply.raw, since: Date.now()};
      current.observer = new MutationObserver(() => { current.since = Date.now(); });
      current.observer.observe(reply.turn, {childList: true, subtree: true, characterData: true});
      observation = current;
    }
    if (Date.now() - observation.since < 2000) return false;
    stopObserving();
    return true;
  }

  globalThis.AiAgentChatGPTReply = {
    buildId,
    editor: page.composer,
    login: () => page.accessGate() === 'sign-in',
    accessGate: page.accessGate,
    busy: reply => reply?.diagnostics?.generationActive ?? page.busy(),
    baseline,
    send: (run, options) => submission.send(run, {...options, readBaseline: baseline}),
    clearSubmittedDraft: (run, posted) => submission?.clearSubmittedDraft(run, posted),
    answer,
    settled,
    stopObserving,
    isChatPage: () => location.pathname === '/' || Boolean(conversation()) || temporary(),
    conversation,
  };
})();
