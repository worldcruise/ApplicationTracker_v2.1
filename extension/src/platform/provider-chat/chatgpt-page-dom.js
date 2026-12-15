// Adapted from Bulk Prompt Runner 0.1.23 (Baseline/bulk prompt.zip).
(() => {
  if (globalThis.AiAgentChatGPTDOM) return;
  const composerSelector = [
    "#prompt-textarea", '[data-testid="prompt-textarea"]', "[data-composer-markdown][contenteditable]",
    "[data-composer-editor-host] [contenteditable=true]", "textarea#mobile-composer-prompt",
    "textarea[data-mobile-composer-prompt]", "form textarea[name=prompt]",
    'div[contenteditable="true"][data-id="root"]', 'textarea[data-id="root"]',
  ].join(",");
  const sendSelector = 'button[data-testid="send-button"], button[data-testid="fruitjuice-send-button"], button[aria-label="Send" i], button[aria-label="Send prompt" i], button[aria-label="Send message" i], button[aria-label="Submit prompt" i]';
  const submitSelector = 'button[type="submit"], button#composer-submit-button, button[data-testid="composer-submit-button"]';
  const attachmentSelector = 'button[aria-label^="Remove file" i], button[aria-label^="Remove attachment" i], button[aria-label^="Remove image" i], [data-testid="composer-attachment"], [data-testid="file-preview"], [data-testid="file-thumbnail"], [data-testid="attachment-preview"], [data-testid="attachment"], [data-file-id], [data-state="uploading"]';
  const stopSelector = 'button[data-testid="stop-button"], button[data-testid="fruitjuice-stop-button"], button[data-testid="stop-generating-button"], button[aria-label="Stop generating" i], button[aria-label="Stop streaming" i], button[aria-label="Stop response" i], button[title="Stop generating" i]';
  const composerStopSelector = stopSelector + ', button[aria-label="Stop" i]';
  const recordSelector = 'button[data-testid="record-button"], button[data-testid="dictate-button"], button[aria-label="Record" i], button[aria-label="Start recording" i], button[aria-label="Dictate" i], button[aria-label="Start dictation" i], button[title="Record" i]';
  const userTurnSelector = '[data-testid="user-turn"], [data-testid^="user-turn-"]';
  const assistantTurnSelector = '[data-testid="assistant-turn"], [data-testid^="assistant-turn-"]';
  const structuralTurnSelector = [
    '[data-testid^="conversation-turn"]',
    "[data-content-search-turn-key]", "[data-chatgpt-search-turn-key]", "[data-turn-key]", "[data-turn-id]",
    userTurnSelector, assistantTurnSelector,
  ].join(",");
  const articleSelector = 'article, [role="article"], [class*="group/conversation-turn"]';
  const turnSelector = `${structuralTurnSelector},${articleSelector}`;
  const messageIdSelector = "[data-message-id], [data-chatgpt-search-message-ids]";
  const agentBoundarySelector = "[data-chatgpt-agent-turn-start]";
  const mainSelector = 'main, [role="main"]';
  const roleAttributes = ["data-message-author-role", "data-message-author", "data-author-role", "data-conversation-role", "data-turn", "data-role"];
  const roleSelectors = (role) => roleAttributes.map((attribute) => `[${attribute}="${role}"]`);
  const userSelector = [
    ...roleSelectors("user"), userTurnSelector, '[data-user-message-bubble]', '[data-testid="user-message"]',
    '[data-content-search-unit-key$=":user"]', '[data-chatgpt-search-unit-key$=":user"]',
  ].join(",");
  const userBubbleSelector = `${userSelector}, .user-message-bubble`;
  const userBodySelector = `${userBubbleSelector}, .whitespace-pre-wrap`;
  const assistantSelector = [
    ...roleSelectors("assistant"), assistantTurnSelector, '[data-testid="assistant-message"]',
    '[data-content-search-unit-key$=":assistant"]', '[data-chatgpt-search-unit-key$=":assistant"]',
  ].join(",");
  const authorSelector = `${assistantSelector},${userSelector}`;
  const markerSelector = `${authorSelector},:is(${turnSelector}):is([aria-label],[aria-labelledby])`;
  const answerBodySelector = '.markdown, [data-message-content], .prose, [data-markdown-text-style="assistant-message"]';
  const editorContentSelector = ".cm-editor .cm-content";
  const codePanelSelector = '[data-testid="code-block"], [data-code-block], [data-markdown-copy="code-block"]';
  const codeControlsSelector = 'header, button, [role="button"], [role="toolbar"], svg, [hidden], .cm-placeholder';
  const headingSelector = 'h2, h3, h4, h5, h6, [role="heading"]';
  const boundarySelector = `${headingSelector},${agentBoundarySelector}`;
  const transcriptSelector = `${turnSelector},${messageIdSelector},${markerSelector},${boundarySelector}`;
  const reasoningSelector = '[data-role="reasoning"], [data-message-type="reasoning"], [data-testid="reasoning"], [data-testid="thinking"], [data-markdown-text-tone="tertiary"], [data-conversation-role="tool"]';
  const activitySelectors = [
    ["Streaming marker", '.result-thinking, [data-streaming="true"], [data-is-streaming="true"], [data-state="streaming"], [data-state="generating"]'],
    ["Streaming style", '.result-streaming'],
    ["Busy flag", '[aria-busy="true"]'],
    ["Progress bar", '[role="progressbar"]'],
  ];
  const endSelector = '[data-testid="copy-turn-action-button"], [data-testid="good-response-turn-action-button"], [data-testid="bad-response-turn-action-button"], button[aria-label="Copy"], button[aria-label="Copy response"], button[aria-label="Copy message"], button[aria-label="Good response"], button[aria-label="Bad response"]';
  const disabled = node => node.matches(':disabled, [aria-disabled="true"], [data-disabled="true"]');

  function visible(element) {
    return element instanceof HTMLElement && element.getClientRects().length > 0 &&
      !element.closest('[hidden], [aria-hidden="true"], [inert]') &&
      getComputedStyle(element).visibility !== "hidden";
  }

  function main(editor = composer()) {
    const composerRegion = editor?.closest(mainSelector);
    if (composerRegion) return composerRegion;

    const regions = [...document.querySelectorAll(`${mainSelector}, [data-scroll-root]`)].filter(transcriptElement);
    return regions.find((region) => [...region.querySelectorAll(
      `${structuralTurnSelector},${messageIdSelector},${userSelector},${assistantSelector}`,
    )].some(transcriptElement)) || regions[0] || document.body || document.documentElement;
  }

  function accessGate() {
    if (/^(?:just a moment|checking your browser)\b/i.test(document.title.trim()) &&
        /(?:challenge|verify|checking|enable javascript and cookies)/i.test(document.body?.innerText.slice(0, 400) || "")) {
      return "verification";
    }
    if (/^\/(?:auth|login|sign_in)(?:\/|$)/i.test(location.pathname)) return "sign-in";
    const authControls = 'form[data-logged-out], [data-testid="login-button"], [data-testid="log-in-button"], [data-testid="sign-in-button"], [data-testid="signup-button"], ' +
      'a[href^="/auth/login"], a[href^="https://chatgpt.com/auth/login"]';
    if ([...document.querySelectorAll(authControls)].some((node) => visible(node) && !node.closest(turnSelector))) {
      return "sign-in";
    }
    return [...document.querySelectorAll("header, #page-header, [role=dialog]")].some((area) =>
      !area.closest(turnSelector) && [...area.querySelectorAll("button, a")].some((node) =>
        visible(node) && /^(?:log in|sign in|sign up)$/i.test((node.getAttribute("aria-label") || node.textContent).trim())
      )
    ) ? "sign-in" : null;
  }

  function composer() {
    const editorSelector = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]';
    const candidates = [...document.querySelectorAll(composerSelector)].flatMap(node =>
      node.matches(editorSelector) ? [node] : [...node.querySelectorAll(editorSelector)]);
    const writable = element => visible(element) && !disabled(element) && !element.readOnly &&
      !element.closest(`${turnSelector}, ${authorSelector}, nav, aside`);
    return candidates.find(writable) || [...document.querySelectorAll('form textarea, form [contenteditable="true"], form [contenteditable="plaintext-only"]')]
      .find(writable) || null;
  }

  function composerRoot(editor = composer()) {
    return editor?.closest("form") || editor?.closest("[data-composer-body]")?.parentElement ||
      editor?.parentElement?.parentElement;
  }

  function editorText(editor) {
    if (editor instanceof HTMLTextAreaElement) return editor.value;
    const blockSelector = "p, div";
    const decorationSelector = ".ProseMirror-trailingBreak, .ProseMirror-widget";
    const readInline = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (!(node instanceof HTMLElement) || node.matches(decorationSelector)) return "";
      if (node.matches("br")) return "\n";
      return [...node.childNodes].map(readInline).join("");
    };
    function readBlocks(container) {
      const children = [...container.childNodes].filter((node) =>
        !(node instanceof HTMLElement && node.matches(decorationSelector)));
      // A lone break is the visible placeholder for an empty paragraph.
      if (children.length === 1 && children[0] instanceof HTMLElement && children[0].matches("br")) return "";
      const paragraphs = [];
      let inline = "";
      for (const node of children) {
        if (node instanceof HTMLElement && node.matches(blockSelector)) {
          if (inline) paragraphs.push(inline);
          inline = "";
          paragraphs.push(readBlocks(node));
        } else {
          inline += readInline(node);
        }
      }
      if (inline) paragraphs.push(inline);
      return paragraphs.join("\n");
    }
    return readBlocks(editor);
  }

  function hasDraft(editor) {
    return Boolean(editor && /[^\s\u200b\ufeff]/.test(editorText(editor)));
  }

  function hasAttachments(editor) {
    return Boolean(editor && [...(composerRoot(editor)?.querySelectorAll(attachmentSelector) || [])].some(visible));
  }

  function composerButtons(editor = composer()) {
    if (!editor) return [];
    const root = composerRoot(editor);
    const controls = new Set(root instanceof HTMLFormElement ? root.elements : root?.querySelectorAll("button"));
    if (root instanceof HTMLFormElement) {
      // A form-associated Send button can be in a toolbar outside the form.
      for (const button of root.elements) {
        if (!(button instanceof HTMLButtonElement) || root.contains(button) || !button.parentElement) continue;
        for (const neighbor of button.parentElement.children) {
          if (neighbor.matches(composerStopSelector + "," + recordSelector)) controls.add(neighbor);
        }
      }
    }
    return [...controls].filter((button) =>
      button instanceof HTMLButtonElement && visible(button) && !editor.contains(button) &&
      !button.closest(turnSelector));
  }

  function sendControl(editor) {
    const buttons = composerButtons(editor).filter((button) =>
      !button.matches(stopSelector + "," + recordSelector) &&
      !/voice|microphone|dictat|speech|^stop\b/i.test(button.getAttribute("aria-label") || "") &&
      !/voice|microphone|dictat|speech/i.test(button.getAttribute("data-testid") || ""));
    const named = buttons.filter((button) => button.matches(sendSelector));
    const candidates = named.length ? named : buttons.filter((button) => button.matches(submitSelector));
    if (!candidates.length) return {status: "missing"};
    const enabled = candidates.filter((button) => !disabled(button));
    if (!enabled.length) return {status: "disabled"};
    if (enabled.length > 1) return {status: "ambiguous"};
    return {status: "ready", button: enabled[0]};
  }

  function renderedElement(node) {
    if (node.closest("form, nav, aside, [hidden], [inert]")) return false;
    const visibility = {visibilityProperty: true, checkVisibilityCSS: true, opacityProperty: true, checkOpacity: true};
    return (node.checkVisibility?.(visibility) ?? visible(node)) ||
      (getComputedStyle(node).display === "contents" && [...node.children].some(renderedElement));
  }

  function transcriptElement(node) {
    return !node.closest('[aria-hidden="true"]') && renderedElement(node);
  }

  function accessibleLabel(node) {
    const ids = node.getAttribute("aria-labelledby")?.trim();
    const label = ids?.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ").trim();
    return label || node.getAttribute("aria-label") || "";
  }

  function labelRole(label) {
    const text = label.trim();
    if (/^(?:you said|user(?:\s+turn(?:\s+\d+)?)?)\s*:?$/i.test(text)) return "user";
    if (/^(?:chatgpt said|assistant(?:\s+turn(?:\s+\d+)?)?)\s*:?$/i.test(text)) return "assistant";
    return null;
  }

  function markerRole(node) {
    if (node.matches(userSelector)) return "user";
    if (node.matches(assistantSelector) || node.matches(agentBoundarySelector)) return "assistant";
    const label = accessibleLabel(node);
    return labelRole(label || (node.matches(headingSelector) ? node.textContent : ""));
  }

  function follows(earlier, later) {
    return Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  function enclosingTurn(node) {
    const wrapper = node.closest(structuralTurnSelector) || node.closest(articleSelector);
    if (wrapper) return wrapper;
    const identified = node.closest(messageIdSelector);
    const author = node.closest(authorSelector);
    return author?.contains(identified) ? author : identified || author;
  }

  function insideMessage({turn, start, end}, node) {
    return turn.contains(node) && (node === start || follows(start, node)) &&
      (!end || (follows(node, end) && !node.contains(end)));
  }

  function matchingElements(root, selector) {
    const elements = [...root.querySelectorAll(selector)];
    if (root.matches(selector)) elements.unshift(root);
    return elements;
  }

  function messageElements(message, selector) {
    return matchingElements(message.turn, selector).filter((node) => insideMessage(message, node) &&
      transcriptElement(node) && (enclosingTurn(node) || message.turn) === message.turn);
  }

  function isUserBody(node) {
    return node.matches(userBubbleSelector) || !node.closest(answerBodySelector + ", pre");
  }

  function identifier(node) {
    return node?.getAttribute("data-message-id") || node?.getAttribute("data-chatgpt-search-message-ids") || null;
  }

  function transcript(scope = main()) {
    const turns = new Map();
    for (const node of scope.querySelectorAll(transcriptSelector)) {
      if (node.parentElement?.closest(answerBodySelector + ", pre") || node.closest(reasoningSelector)) continue;
      const role = markerRole(node);
      const container = enclosingTurn(node);
      const turn = container && scope.contains(container) ? container : node;
      if (node.matches(headingSelector) && (!role || turn === node)) continue;
      const boundary = node.matches(boundarySelector) && turn !== node;
      if (!transcriptElement(boundary ? node.parentElement : node)) continue;
      if (!turns.has(turn)) turns.set(turn, []);
      if (!role) continue;
      const sections = turns.get(turn);
      const previous = sections.at(-1);
      const parentId = node.closest(messageIdSelector);
      const identified = turn.contains(parentId) ? parentId : null;
      const previousId = previous?.identified;
      const distinct = identified && previousId && identifier(identified) !== identifier(previousId) &&
        !previousId.contains(identified) && !identified.contains(previousId);
      if (previous?.role !== role || distinct) {
        sections.push({role, start: node, identified});
      } else if (identified && (!previousId || previousId.contains(identified))) {
        previous.identified = identified;
      }
    }

    const users = [];
    const answers = [];
    const messageTurns = new Set();
    for (const [turn, sections] of turns) {
      if (!sections.length) {
        const message = {turn, start: turn};
        const identified = turn.matches(structuralTurnSelector) || messageElements(message, messageIdSelector).length;
        const userBody = messageElements(message, userBodySelector).some(isUserBody);
        // Chat turns with structural markers and a rendered reply body can lack author labels.
        if (identified && !userBody && messageElements(message, answerBodySelector).length) {
          sections.push({role: "assistant", start: turn});
        }
      }
      if (sections.length) messageTurns.add(turn);
      sections.forEach(({role, start, identified}, index) => {
        const messages = role === "assistant" ? answers : users;
        messages.push({turn, start, end: sections[index + 1]?.start, identified,
          onlySection: sections.length === 1, messageTurns});
      });
    }
    const byPosition = (a, b) => follows(a.start, b.start) ? -1 : 1;
    return {users: users.sort(byPosition), answers: answers.sort(byPosition)};
  }

  function messageId(message) {
    const candidate = message.identified;
    const identified = candidate && !candidate.contains(message.end || null) ? candidate : replyElements(message, messageIdSelector)[0];
    return identifier(identified);
  }

  function userText(message) {
    const bodies = messageElements(message, userBodySelector).filter(isUserBody);
    // Prefer a specific bubble over its turn wrapper or a collapse control.
    const nodes = bodies.filter(node => !bodies.some(other => other !== node && node.contains(other)));
    if (nodes.length) return nodes.map(node => node.textContent).join("\n");
    if (message.start.matches(boundarySelector) || message.end || !message.onlySection) {
      const contents = messageElements(message, '[data-message-content]');
      return contents.map(node => node.textContent).join("\n");
    }
    return message.start.textContent || "";
  }

  function hasCollapsedPrompt(message) {
    return messageElements(message, 'button, [role="button"]').some(control =>
      control.getAttribute('aria-expanded') !== 'true' &&
      /^(?:show|see|read) more\b|^expand (?:message|prompt)\b/i.test((control.getAttribute('aria-label') || control.textContent).trim()));
  }

  function belongsToReply(answer, node) {
    // Layout wrappers can sit inside a reply. A distinct message or prompt bubble ends that scope.
    if (node.closest(reasoningSelector)) return false;
    for (let element = node; element && element !== answer.turn; element = element.parentElement) {
      if (answer.messageTurns.has(element) || element.matches(userBubbleSelector)) return false;
    }
    return true;
  }

  function replyElements(answer, selector, accept = renderedElement) {
    const candidates = matchingElements(answer.turn, selector)
      .filter((node) => accept(node) && belongsToReply(answer, node));
    let elements = candidates.filter((node) => insideMessage(answer, node));
    // Some single-speaker turns put their author marker after the rendered answer.
    if (!elements.length && answer.onlySection && answer.start !== answer.turn && !answer.start.matches(agentBoundarySelector) &&
        !matchingElements(answer.turn, userBodySelector).some(isUserBody)) {
      elements = candidates;
    }
    const adjoining = adjoiningReplyContainer(answer);
    if (adjoining) elements.push(...matchingElements(adjoining, selector).filter(accept));
    return elements;
  }

  function replyText(answer) {
    let selector = answerBodySelector;
    let bodies = replyElements(answer, selector);
    if (!bodies.length) {
      selector = "p, pre, blockquote, ul, ol";
      bodies = replyElements(answer, selector);
    }
    if (bodies.length) {
      return bodies.filter((node) => !bodies.includes(node.parentElement?.closest(selector)))
        .map((node) => node.innerText || node.textContent).join("\n");
    }
    return !answer.end && !answer.start.matches(boundarySelector) && markerRole(answer.start) === "assistant"
      ? answer.start.innerText || answer.start.textContent : "";
  }

  function stopButton(editor = composer()) {
    return [...document.querySelectorAll(stopSelector)].find(button =>
      visible(button) && !disabled(button) && !button.closest(`pre, ${turnSelector}, ${authorSelector}`)) ||
      composerButtons(editor).find(button => !disabled(button) && button.matches(composerStopSelector));
  }

  function isStandaloneCode(node) {
    const panel = node.closest(codePanelSelector);
    return getComputedStyle(node).display === "block" || Boolean(panel &&
      !panel.querySelector(`pre, ${editorContentSelector}`) && panel.querySelectorAll("code").length === 1);
  }

  function isCodeSource(node) {
    return renderedElement(node) && (!node.matches("code") ||
      (!node.parentElement?.closest("code") && (node.closest(`pre, ${editorContentSelector}`) || isStandaloneCode(node))));
  }

  function replyCodeSources(answer) {
    // A visible syntax layer can be hidden from assistive technology.
    const elements = new Set(replyElements(answer, `pre, code, ${editorContentSelector}`, isCodeSource));
    const sources = new Map();
    for (const element of elements) {
      const pre = element.closest("pre");
      const editor = element.closest(editorContentSelector);

      // Each preformatted wrapper or editor represents one block, even if it has multiple layers.
      const root = elements.has(pre) ? pre : elements.has(editor) ? editor : element;
      if (!sources.has(root) || sources.get(root).matches("pre") || element === editor) {
        sources.set(root, element);
      }
    }
    return sources;
  }

  function preformattedText(node, includeBreaks = true) {
    return [...node.childNodes].map((child) => {
      if (child.nodeType === Node.TEXT_NODE) return child.textContent;
      if (!(child instanceof Element) || child.matches(codeControlsSelector)) return "";
      const style = getComputedStyle(child);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return "";
      if (child.matches("br")) return includeBreaks ? "\n" : "";
      return preformattedText(child, includeBreaks);
    }).join("");
  }

  function readCodeSource(source) {
    if (!source.matches(editorContentSelector)) {
      const text = preformattedText(source);
      return !text && source.matches("pre") && source.querySelector("code") ? null : text;
    }

    // CodeMirror can omit lines or parts of lines outside the viewport.
    const lines = [...source.children];
    if (!lines.length || lines.some((line) => !line.matches(".cm-line")) ||
        source.querySelector(".cm-gap, .cm-lineGap, .cm-foldPlaceholder, .cm-specialChar, .cm-line div[style]")) return null;
    // The editor uses a placeholder <br> for an empty line. The line wrapper supplies its newline.
    return lines.map((line) => preformattedText(line, false)).join("\n");
  }

  function replyActivity(scope, {answer, localOnly = false, completionControl = false, responseMatched = false} = {}) {
    return activitySelectors.filter(([label, selector]) => {
      if (label === "Streaming style" && (completionControl || responseMatched)) return false;
      if (label === "Streaming marker" && completionControl) return false;
      if (localOnly) return answer && (messageElements(answer, selector).length > 0 ||
        answer.onlySection && answer.turn.matches(selector) && transcriptElement(answer.turn));
      return matchingElements(scope, selector).some(node =>
        transcriptElement(node) && (!answer || node === answer.turn || !enclosingTurn(node) || insideMessage(answer, node)));
    }).map(([label]) => label);
  }

  function busy(scope = main(), editor) {
    return Boolean(stopButton(editor)) || replyActivity(scope).length > 0;
  }

  function isReplyAction(button) {
    return !disabled(button) && !button.closest(`pre, ${reasoningSelector}`) &&
      (!button.closest(answerBodySelector) || button.getAttribute("data-testid")?.endsWith("-turn-action-button"));
  }

  function adjoiningReplyContainer(answer) {
    const container = answer.turn.nextElementSibling;
    if (answer.end || answer.turn.matches(turnSelector) || !container) return null;
    const separateMessage = matchingElements(container, transcriptSelector).some((node) =>
      !node.parentElement?.closest(answerBodySelector + ", pre") &&
      (!node.matches(headingSelector) || markerRole(node)));
    if (separateMessage || matchingElements(container, userBodySelector).some(isUserBody)) return null;

    // The body and its toolbar can share the sibling immediately after a bare assistant marker.
    return matchingElements(container, endSelector).some((button) => transcriptElement(button) && isReplyAction(button))
      ? container : null;
  }

  function hasEndActions(answer) {
    return messageElements(answer, endSelector).some(isReplyAction) || Boolean(adjoiningReplyContainer(answer));
  }

  function failureMessage(scope) {
    const alerts = scope.querySelectorAll('[role="alert"], [data-testid="error-message"]');
    for (const alert of alerts) {
      if (!visible(alert)) continue;
      const text = (alert.innerText || alert.textContent).trim();
      if (/error generating|failed to generate|something went wrong|network error|reached (?:your|the).*limit|too many requests/i.test(text)) {
        return text.slice(0, 350);
      }
    }
    return null;
  }

  function readReply(answer, ordinal, includeBlocks) {
    const blocks = includeBlocks ? [...replyCodeSources(answer)].map(([root, source]) => {
      const language = source.getAttribute("data-language") || root.getAttribute("data-language") ||
        root.closest(codePanelSelector)?.getAttribute("data-language") ||
        (source.getAttribute("class") || "").match(/(?:^|\s)language-([^\s]+)/)?.[1] || null;
      return {language, text: readCodeSource(source)};
    }) : [];
    return {ordinal, id: messageId(answer), text: replyText(answer), blocks};
  }

  globalThis.AiAgentChatGPTDOM = {
    main, accessGate, composer, editorText, hasDraft, hasAttachments, sendControl, transcript, messageId, userText, hasCollapsedPrompt,
    busy, replyActivity, stopButton, hasEndActions, failureMessage, readReply, follows,
  };
})();
