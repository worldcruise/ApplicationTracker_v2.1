import { createGenerationStore } from './generation-store.mjs';
import { createQueueStore } from '../../modules/job-queue/queue-store.mjs';
import { generationInstructions, isChatGPTUnlinkedPage, providerHome, providerUrl, runMarker, runningPhases, validateGeneration } from '../../modules/document-generation/generation-data.mjs';
import { providerTabs, inspectProviderTab, firstIdleProviderTab, focusProviderTab, tabUrl, tabDocument,
  providerAdapterScripts, chatGPTReservations, selectChatGPTTab, navigateIdleChatGPTTab, chatGPTReplyTimeout,
  generationTabKey as tabKey, managedAiTabKey, activeAnswerBatches, reservedGeneration, readAiTabCounts } from '../../platform/provider-chat/ai-tabs.mjs';
import { chatProviderForUrl, requestChatUrl, savedChatUrl } from '../../platform/provider-chat/saved-chat.mjs';
import { generationDiagnostics } from '../../modules/document-generation/generation-diagnostics.mjs';
import { readDocumentSettings, readDocumentDeliverySettings, readResumeParallelTabs, RESUME_TAB_OPTIONS } from '../../modules/document-generation/document-settings.mjs';
import { createJobQueue, applyGeneratedJobMetadata, jobCardFields } from '../../modules/job-queue/job-queue.mjs';
import {readWritingPrompts} from '../../modules/prompt-library/writing-prompts.mjs';
import {aiClipboard} from '../../platform/chrome/ai-clipboard.js';
import {DOCUMENT_CONTRACT_VERSION} from '../../modules/document-generation/document-contract.mjs';
import {newGenerationSettings,retiredJobGeneration,sameGenerationSelection} from '../../modules/document-generation/generation-selection.mjs';
import {manualRetrievalContext,validateManualRetrieval} from '../../modules/document-generation/manual-documents.mjs';

const summary = ({ job, prompt, raw, result, captureBoundaries, manualPrompt, manualAnswer, initialClipboardHash, promptCopied, ...run }) => run;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function clearFreshComposer(home) {
  let edited = false;
  const markEdited = event => { if (event.isTrusted) edited = true; };
  const isFresh = () => !edited && location.origin + location.pathname === home && !location.search && !location.hash;
  const findEditor = () => [...document.querySelectorAll('#prompt-textarea, #chat-input, main form textarea, textarea[placeholder*="DeepSeek"], main [contenteditable="true"][role="textbox"]')]
    .find(editor => editor.getClientRects().length && !editor.disabled && !editor.readOnly);
  document.addEventListener('beforeinput', markEdited, true);
  document.addEventListener('input', markEdited, true);
  try {
    for (let check = 0; check < 20 && isFresh() && !findEditor(); check++) {
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 1000));
      if (!isFresh()) return;
      const editor = findEditor();
      if (!editor) continue;
      if (editor instanceof HTMLTextAreaElement) Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, '');
      else if (editor.isContentEditable) editor.textContent = '';
      else continue;
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    }
  } finally {
    document.removeEventListener('beforeinput', markEdited, true);
    document.removeEventListener('input', markEdited, true);
  }
}
const needsHome = run => !run.url && !run.sendIntentAt && !run.usesExistingTab;
const composerMismatch = 'prompt_text_mismatch';
const unboundComposerRetry = run => run.provider === 'chatgpt' && run.composerRetried &&
  run.phase === 'opening' && run.tabId == null && !run.sendIntentAt;
const trackingStaleMs = 45000, recoveryRetryMs = 15000;
function failedComposerDocuments(run) {
  const documents = run.failedComposerDocuments || [];
  // Earlier builds kept only the last failed document on the run.
  if (run.provider === 'chatgpt' && run.code === composerMismatch && run.documentId &&
      !run.sendIntentAt && run.diagnostics?.dispatched === false && !documents.includes(run.documentId)) {
    return [...documents, run.documentId];
  }
  return documents;
}
// Serialized into the provider tab. Current document prompts have no legacy
// DOCUMENT_RUN marker, so recovery must use the same matcher as reply capture.
function hasPostedGenerationPrompt(provider,run){
  const adapter=provider==='chatgpt'?globalThis.AiAgentChatGPTReply:globalThis.AiAgentDeepSeekGeneration;
  return Boolean(adapter?.answer(run).user);
}
export function createGenerationService({ browser = chrome, store = createGenerationStore(), jobs = createQueueStore(), managedTabs = false,
  now = Date.now, uuid = () => crypto.randomUUID(), trackingTimeoutMs = 4000, onComplete = () => {}, onTabClosed = () => {}, readResumePrompt=async job=>job.input.prompt||'',clipboard=(operation,text)=>aiClipboard(operation,text,browser) } = {}) {
  const notify = () => { void browser.runtime.sendMessage({ type: 'generation.changed' }).catch(() => {}); };
  const get = async id => store.get ? store.get(id) : (await store.read()).runs.find(run => run.id === id);
  const summaries = async () => store.summaries ? store.summaries() : (await store.read()).runs.map(summary);
  const connections = new Map();
  const providerConnections = new Map();
  const recovering = new Map(), recoveryAttempts = new Map();
  const finalizing = new Map();
  const resetting = new Map();
  const tabCountsPending = new Map();
  let disposed = false;
  const tracked = run => run && !retiredJobGeneration(run) && runningPhases.includes(run.phase);
  const deepseekActive = run => run?.provider === 'deepseek' && !retiredJobGeneration(run) && [...runningPhases, 'validating'].includes(run.phase);
  const deepseekAtLimit = (runs, id, limit) => {
    const others = runs.filter(run => run.id !== id && deepseekActive(run));
    return others.length >= limit;
  };
  const deepseekLimitMessage = 'DeepSeek has reached its active job limit. Finish or stop tracking an active job before starting another.';
  function tabCounts(provider) {
    if (!tabCountsPending.has(provider)) tabCountsPending.set(provider, summaries()
      .then(runs => readAiTabCounts(browser, runs.filter(run => !retiredJobGeneration(run)), provider))
      .finally(() => tabCountsPending.delete(provider)));
    return tabCountsPending.get(provider);
  }
  function noManagedTab(provider) {
    return Object.assign(Error(`Add a ${provider === 'deepseek' ? 'DeepSeek' : 'ChatGPT'} tab with + in the AI tabs inspector, or wait for a registered tab to become idle.`), { code: 'managed-tab-unavailable' });
  }
  async function registerableTabs(provider) {
    const [tabs, session] = await Promise.all([providerTabs(provider, browser), browser.storage.session.get(null)]);
    return tabs.filter(tab => session[managedAiTabKey(tab.id)] !== provider)
      .map(tab => ({ id: tab.id, title: tab.title?.trim() || `Tab ${tab.id}` }));
  }
  async function changeManagedTabs(provider, action, windowId, tabId) {
    if (!providerHome(provider)) throw Error('Choose ChatGPT or DeepSeek.');
    if (action === 'add') {
      const tab = await browser.tabs.create({ url: providerHome(provider), active: true, ...(Number.isInteger(windowId) ? { windowId } : {}) });
      try { await browser.storage.session.set({ [managedAiTabKey(tab.id)]: provider }); }
      catch (error) { await browser.tabs.remove(tab.id); throw error; }
    } else if (action === 'register') {
      await scheduleProvider(provider, async () => {
        if (!(await registerableTabs(provider)).some(tab => tab.id === tabId)) {
          throw Error('That tab is already registered or is no longer open for this provider.');
        }
        await browser.storage.session.set({ [managedAiTabKey(tabId)]: provider });
      });
    } else if (action === 'remove') {
      const close = async () => {
        const [tabs, session, runs] = await Promise.all([providerTabs(provider, browser), browser.storage.session.get(null), summaries()]);
        const reserved = await chatGPTReservations(browser, runs);
        const busy = new Set([...reserved.tabs, ...runs.filter(reservedGeneration).map(run => run.tabId)]);
        for (const batch of activeAnswerBatches(session, provider)) busy.add(batch.tabId);
        const tab = await firstIdleProviderTab(provider, { browser, excludeTabIds: busy,
          tabs: tabs.filter(tab => session[managedAiTabKey(tab.id)] === provider).sort((a, b) => b.id - a.id) });
        if (!tab) throw Error('There is no idle registered tab to close.');
        await browser.tabs.remove(tab.id);
        await browser.storage.session.remove(managedAiTabKey(tab.id));
      };
      await scheduleProvider(provider, close);
    } else throw Error('Choose + or − to manage AI tabs.');
    notify();
  }
  async function resetDeliveredTab(id) {
    if (resetting.has(id)) return resetting.get(id);
    const task = (async () => {
      const run = await get(id);
      if (run?.downloads?.tabReset !== 'pending') return;
      const { tabId, provider } = run, home = providerHome(provider);
      const registration = managedAiTabKey(tabId);
      try {
        if (run.manualResult || !run.sendIntentAt || run.submissionSource === 'observed') return;
        await wait(3000);
        const current = await get(id);
        const tab = await browser.tabs.get(tabId);
        const session = await browser.storage.session.get([registration, tabKey(tabId)]);
        if (current?.downloads?.tabReset !== 'pending' || current.tabId !== tabId ||
            session[registration] !== provider || session[tabKey(tabId)] !== id ||
            (run.url ? providerUrl(tabUrl(tab), provider, true) !== run.url : tabUrl(tab) !== home)) return;
        const inspected = await inspectProviderTab(tab, provider, browser);
        if (!inspected.ready || !run.url && (!run.documentId || inspected.documentId !== run.documentId)) return;
        if ((await browser.storage.session.get(tabKey(tabId)))[tabKey(tabId)] !== id || tabUrl(await browser.tabs.get(tabId)) !== tabUrl(tab)) return;
        await browser.tabs.update(tabId, { url: home });
        for (let attempt = 0; attempt < 20; attempt++) {
          const next = await browser.tabs.get(tabId);
          if (next.status === 'complete' && !next.pendingUrl && next.url === home) {
            await browser.scripting.executeScript({ target: tabDocument(tabId), func: clearFreshComposer, args: [home] });
            break;
          }
          if (tabUrl(next) !== home) break;
          await wait(250);
        }
      } catch { /* Keep the downloaded resume if the tab was closed or changed. */ }
      finally {
        await patch(id, current => current.downloads?.tabReset === 'pending' && current.downloads.startedAt === run.downloads.startedAt
          ? { downloads: { ...current.downloads, tabReset: 'finished' } } : null);
      }
    })().finally(() => resetting.delete(id));
    resetting.set(id, task);
    return task;
  }
  async function bounded(operation, timeoutMs = trackingTimeoutMs) {
    let timer;
    try {
      return await Promise.race([operation, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('The AI tab is not responding.')), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  function diagnosticUpdate(value) {
    const diagnostics = generationDiagnostics(value);
    if (!diagnostics) return {};
    return diagnostics.stage === 'capture' ? { captureDiagnostics: diagnostics, captureDiagnosticAt: now() } : { diagnostics, diagnosticAt: now() };
  }
  const owned = async run => Number.isInteger(run.tabId) && (await browser.storage.session.get(tabKey(run.tabId)))[tabKey(run.tabId)] === run.id;
  async function patch(id, edit, announce = true) {
    const editRun=run=>{
      if(!run)throw new Error('This generation no longer exists.');
      const delta=edit(run);return delta?{...run,...delta,updatedAt:now()}:run;
    };
    const { value } = store.update ? await store.update(id,editRun) : await store.change(state => {
      const index = state.runs.findIndex(run => run.id === id);
      if (index < 0) throw new Error('This generation no longer exists.');
      return state.runs[index] = editRun(state.runs[index]);
    });
    if (announce) notify();
    return value;
  }
  async function availableJob(id) {
    const job = jobs.getJob ? await jobs.getJob(id) : (await jobs.read()).requests.find(job => job.id === id);
    if (!job || job.state === 'cancelled' || job.isExample) throw new Error('Select a saved job to generate documents.');
    return job;
  }
  async function inject(run, { observeOnly = false } = {}) {
    const expectedTab = run.tabId;
    run = await get(run.id);
    if (disposed || !tracked(run) || run.newChatPending || !Number.isInteger(expectedTab) || run.tabId !== expectedTab || observeOnly && !run.sendIntentAt) return;
    if (!await bounded(owned(run))) throw new Error('The browser session changed. Resume this run to reopen its conversation.');
    const tab = await bounded(browser.tabs.get(run.tabId));
    if (tab.frozen || tab.discarded) return;
    if (tab.status === 'loading' || tab.pendingUrl) return; // onUpdated injects once the destination finishes loading.
    if (!tab.url?.startsWith(providerHome(run.provider))) return;
    if (run.url && providerUrl(tab.url, run.provider, true) !== run.url) return;
    if (needsHome(run) && providerUrl(tab.url, run.provider) !== providerHome(run.provider)) return;
    const runner = run.provider === 'chatgpt' ? 'chatgpt-runner.js' : 'generation-deepseek-tab.js';
    const injected = await bounded(browser.scripting.executeScript({ target: tabDocument(run.tabId),
      files: [...providerAdapterScripts(run.provider), 'ai-apply/src/' + runner] }));
    // Injection may wait on a renderer. A result, Stop, or a new tab binding can
    // arrive during that wait; never revive the obsolete task afterward.
    const current = await get(run.id);
    if (disposed || !tracked(current) || current.newChatPending || current.tabId !== expectedTab || observeOnly && !current.sendIntentAt || !await bounded(owned(current))) return;
    await bounded(browser.scripting.executeScript({ target: tabDocument(current.tabId, injected?.[0]?.documentId),
      func: (id, provider) => {
        const runner = provider === 'chatgpt' ? globalThis.AiAgentChatGPTRunner : globalThis.AiAgentDeepSeekRunner;
        runner.start(id);
      }, args: [current.id, current.provider] }));
  }
  async function provision(run) {
    // Record this attempt's binding so a delayed provisioning rejection cannot
    // downgrade a newer actor or a Resume that has already rebound the run.
    const binding = { tabId: run.tabId, documentId: run.documentId || null, actorId: run.actorId || null };
    try {
      if (unboundComposerRetry(run)) await availableJob(run.jobId);
      return await connectProvider(run, true, binding);
    } catch (error) {
      await patch(run.id, current => tracked(current) && !current.sendIntentAt && current.tabId === binding.tabId &&
        (current.documentId || null) === binding.documentId && (current.actorId || null) === binding.actorId
        ? { phase: 'attention', trackingState: null, error: error.message || 'Could not connect to the AI tab. Use Resume to try again.', code: 'connection-failed' } : null);
      throw error;
    }
  }
  async function connectProvider(run, resume, binding = null) {
    // Double-clicks and simultaneous Open/Resume requests share one tab creation.
    if (connections.has(run.id)) {
      const connected = await connections.get(run.id);
      // A simultaneous Open must not swallow the caller's explicit Resume.
      if (resume && !binding && ![...runningPhases, 'complete', 'invalid'].includes(connected.phase)) return connectProvider(connected, true);
      return connected;
    }
    // Select and reserve sequentially so two jobs cannot both take the same idle tab.
    const connect = () => connectProviderRun(run.id, resume, binding);
    const pending = scheduleProvider(run.provider, connect);
    connections.set(run.id, pending);
    try { return await pending; } finally {
      connections.delete(run.id);
    }
  }
  function scheduleProvider(provider, task) {
    if (provider === 'chatgpt') return selectChatGPTTab(browser, task);
    const pending = (providerConnections.get(provider) || Promise.resolve()).catch(() => {}).then(task);
    providerConnections.set(provider, pending);
    return pending.finally(() => { if (providerConnections.get(provider) === pending) providerConnections.delete(provider); });
  }
  async function connectProviderRun(id, resume, binding) {
    let run = await get(id);
    if (binding && !tracked(run)) return run;
    const provider = run.provider, name = provider === 'deepseek' ? 'DeepSeek' : 'ChatGPT';
    const needsDeepSeekSlot = current => provider === 'deepseek' && resume && !deepseekActive(current) && !['complete', 'invalid'].includes(current.phase);
    let tabs = await providerTabs(provider, browser);
    run = await get(id); // A reply can finish while Chrome enumerates its tabs.
    if (binding && !tracked(run)) return run;
    const terminal = ['complete', 'invalid'].includes(run.phase);
    const registeredOnly = managedTabs;
    const session = registeredOnly ? await browser.storage.session.get(null) : null;
    if (session) {
      tabs = tabs.filter(tab => session[managedAiTabKey(tab.id)] === provider);
    }
    const savedUrl = providerUrl(run.url, provider, true);
    if (run.url && !savedUrl && !(provider === 'chatgpt' && isChatGPTUnlinkedPage(run.url))) {
      throw new Error(`This run has an invalid ${name} conversation link.`);
    }
    const conversation = tab => providerUrl(tabUrl(tab), provider, true);
    const { runs } = await store.read();
    const deepseekTabLimit = registeredOnly ? Infinity : provider === 'deepseek' && resume && !terminal ? (await readResumeParallelTabs(browser)).deepseek : null;
    if (needsDeepSeekSlot(run) && deepseekAtLimit(runs, id, deepseekTabLimit)) throw new Error(deepseekLimitMessage);
    const chatgpt = provider === 'chatgpt';
    const allowDraft = chatgpt && !registeredOnly;
    const reservations = chatgpt ? await chatGPTReservations(browser, runs, run.id) : null;
    const otherRuns = runs.filter(item => item.id !== run.id && reservedGeneration(item));
    const reserved = reservations?.tabs || new Set(otherRuns.map(item => item.tabId));
    if (session) for (const batch of activeAnswerBatches(session, provider)) reserved.add(batch.tabId);
    const reservedConversations = reservations?.conversations || new Set(otherRuns.filter(deepseekActive).map(item => providerUrl(item.url, provider, true)).filter(Boolean));
    const failedDocuments = new Set(chatgpt && !run.sendIntentAt && !terminal ? runs.flatMap(failedComposerDocuments) : []);
    const chatBusy = `${name} is still working in this saved conversation. Use Resume after its reply finishes.`;
    if (savedUrl && !terminal && reservedConversations.has(savedUrl)) {
      await patch(run.id, () => ({ phase: 'attention', code: 'chat-busy', error: chatBusy }));
      throw new Error(chatBusy);
    }
    const idleTabs = () => firstIdleProviderTab(provider, { browser, excludeTabIds: reserved, excludeDocumentIds: failedDocuments, allowDraft, tabs });
    const postedPrompt=async candidate=>{
      if(candidate.status==='loading'||candidate.pendingUrl)return false;
      const injected = await browser.scripting.executeScript({target:tabDocument(candidate.id),files:providerAdapterScripts(provider)});
      const {id,jobId,prompt,outputFormat,baseline,sendIntentAt}=run;
      const proof=await browser.scripting.executeScript({target:tabDocument(candidate.id,injected?.[0]?.documentId),func:hasPostedGenerationPrompt,args:[provider,{id,jobId,prompt,outputFormat,baseline,sendIntentAt}]});
      return proof?.[0]?.result===true;
    };
    let postedTab = null;
    if (resume && !run.sendIntentAt && !terminal && run.tabId != null) {
      // A user may have sent a prepared prompt while the extension was stopped.
      // Check posted user turns before idle selection so its streaming reply is
      // observed in place. Loading adapter definitions never starts automation.
      for (const candidate of tabs.filter(tab => !reserved.has(tab.id) && (!savedUrl || conversation(tab) === savedUrl))) {
        if (candidate.status === 'loading' || candidate.pendingUrl) continue;
        try {
          if (await postedPrompt(candidate)) { postedTab = candidate; break; }
        } catch { /* An inaccessible page cannot prove a posted prompt. */ }
      }
    }
    let tab = postedTab || tabs.find(tab => tab.id === run.tabId && (!savedUrl || conversation(tab) === savedUrl));
    let previouslyOwned = tab?.id === run.tabId && await owned(run);
    const knownSubmission = chatgpt && !savedUrl && !terminal && !previouslyOwned && tab && !reserved.has(tab.id) &&
      await sameSubmittedChatGPTDocument(run, tab);
    if (!postedTab && !run.sendIntentAt && !terminal && previouslyOwned && !savedUrl) {
      const state = reserved.has(tab.id) ? null : await inspectProviderTab(tab, provider, browser, {allowDraft});
      if (!state || state.busy || chatgpt && (!state.ready || failedDocuments.has(state.documentId))) { tab = null; previouslyOwned = false; }
      else if (chatgpt) tab = { ...tab, documentId: state.documentId };
    }
    if (!previouslyOwned && !postedTab && !knownSubmission) {
      if (savedUrl) tab = tabs.find(tab => conversation(tab) === savedUrl) || (registeredOnly || chatgpt && !terminal ? await idleTabs() : null);
      else if (!run.sendIntentAt && !terminal) tab = await idleTabs();
      else {
        tab = null;
        for (const candidate of tabs.filter(tab=>!reserved.has(tab.id))) {
          try {
            if (await postedPrompt(candidate)) { tab = postedTab = candidate; break; }
          } catch { /* A loading or inaccessible page is not a verified conversation. */ }
        }
      }
    }
    // Opening/observing a saved reply is safe while it streams. A new submission
    // into that exact conversation must wait rather than target a different job.
    if (tab && savedUrl && !postedTab && !run.sendIntentAt && !terminal) {
      const page = reserved.has(tab.id) ? null : await inspectProviderTab(tab, provider, browser);
      if (!page || page.busy) {
        await patch(run.id, () => ({ phase: 'attention', code: 'chat-busy', error: chatBusy }));
        throw new Error(chatBusy);
      }
      if (failedDocuments.has(page.documentId)) tab = await idleTabs();
    }
    const freshChat = !savedUrl && !run.sendIntentAt && !postedTab && !terminal;
    const targetUrl = savedUrl || providerHome(provider);
    const navigate = tab && (freshChat || savedUrl) && providerUrl(tabUrl(tab), provider) !== targetUrl;
    const createTab = !registeredOnly && !tab && (Boolean(savedUrl) || !run.sendIntentAt && !terminal);
    const openingChat = chatgpt && Boolean(navigate);
    if (createTab) tab = await browser.tabs.create({ url: 'about:blank', active: true });
    if (!tab) {
      if (registeredOnly) throw noManagedTab(provider);
      const error = `This run has no saved conversation link. Open its ${name} conversation in a browser tab, then use Resume. Nothing will be resent.`;
      if (!terminal) await patch(run.id, () => ({ phase: 'attention', code: 'chat-tab-missing', error }));
      throw new Error(terminal ? `Open the original ${name} conversation in a tab. The captured documents are still available through Manual retrieval.` : error);
    }
    if (terminal) {
      // A completed job only views the conversation. It must not take the session
      // binding away from a newer job using that same tab.
      if (createTab || registeredOnly && navigate) await browser.tabs.update(tab.id, { url: savedUrl, active: true });
      await focusProviderTab(tab, browser);
      return patch(run.id, () => ({ tabId: tab.id, documentId: null, actorId: null }));
    }
    let value;
    try { ({ value } = await store.change(state => {
      const index = state.runs.findIndex(item => item.id === run.id), current = state.runs[index];
      if (binding && !tracked(current)) throw new Error('Tracking stopped.');
      if (needsDeepSeekSlot(current) && deepseekAtLimit(state.runs, run.id, deepseekTabLimit)) throw new Error(deepseekLimitMessage);
      if (state.runs.some(item => item.id !== run.id && item.tabId === tab.id && [...runningPhases, 'validating'].includes(item.phase))) {
        throw new Error(`That ${name} tab is already processing another job. Wait for it to finish or stop tracking that run.`);
      }
      const rejected = failedComposerDocuments(current);
      return state.runs[index] = { ...current, tabId: tab.id, usesExistingTab: !freshChat, newChatPending: openingChat,
        ...(rejected.length ? {failedComposerDocuments: rejected} : {}),
        ...(chatgpt && current.sendIntentAt && current.freshChatAtSend === undefined && current.usesExistingTab === false ?
          {freshChatAtSend: true} : {}),
        ...(freshChat&&!current.sendIntentAt?{baseline:null}:{}),
        ...(!previouslyOwned || freshChat || current.tabId !== tab.id ? { documentId: null, actorId: null } : {}),
        url: freshChat ? null : savedUrl || (chatgpt && current.sendIntentAt && !postedTab ? null : conversation(tab)),
        ...(resume && !['complete', 'invalid'].includes(current.phase) ? { phase: current.sendIntentAt ? 'submitted' : 'preparing', trackingState: null, error: '', code: '' } : {}), updatedAt: now() };
    })); } catch (error) {
      if (createTab) await browser.tabs.remove(tab.id).catch(() => {});
      throw error;
    }
    if (binding) Object.assign(binding, { tabId: value.tabId, documentId: value.documentId || null, actorId: value.actorId || null });
    const previousOwner = (await browser.storage.session.get(tabKey(tab.id)))[tabKey(tab.id)];
    await browser.storage.session.set({ [tabKey(tab.id)]: run.id }); notify();
    if (previousOwner && (openingChat || freshChat || previousOwner !== run.id)) {
      await bounded(browser.tabs.sendMessage(tab.id, { type: 'generation.stop', id: previousOwner })).catch(() => {});
    }
    // Reserve before navigating, then check the selected document again before
    // leaving it. Resume generation can replace a draft in that idle tab.
    if (openingChat) {
      try {
        value = await get(run.id);
        if (!tracked(value) || value.tabId !== tab.id || !await owned(value)) return value;
        await navigateIdleChatGPTTab(tab, targetUrl, browser, {allowDraft});
        value = await patch(run.id, current => current.tabId === tab.id ? { newChatPending: false } : null);
      } catch (error) {
        await patch(run.id, current => current.tabId === tab.id && tracked(current) ?
          { newChatPending: false, phase: 'attention', code: 'new-chat-not-ready', error: error.message } : null);
        throw error;
      }
      if (!tracked(value) || value.tabId !== tab.id || !await owned(value)) return value;
    }
    if (createTab || navigate && !chatgpt) await browser.tabs.update(tab.id, { url: targetUrl, active: true });
    await focusProviderTab(tab, browser);
    if (runningPhases.includes(value.phase)) await inject(value);
    return value;
  }
  async function documentPromptJob(job){
    const prepared=await readResumePrompt(job);
    return {...job,input:{...job.input,prompt:typeof prepared==='string'?prepared:prepared.text,...prepared?.values?{promptValues:prepared.values}:{}}};
  }
  async function copyPrompt(jobId) {
    const job=await availableJob(jobId);
    if(job.capturePending)throw Error('Save the captured job details before copying the document prompt.');
    const documentSettings=newGenerationSettings(job,await readDocumentSettings(browser)),writing=await readWritingPrompts(browser);
    const promptJob=await documentPromptJob(job);
    await clipboard('write',generationInstructions(promptJob,documentSettings,writing));
    return {copied:true};
  }
  async function start(jobId, provider, {tabLimit} = {}) {
    if (!providerHome(provider)) throw new Error('Choose ChatGPT or DeepSeek.');
    const job = await availableJob(jobId), id = uuid();
    if (job.capturePending) throw new Error('Save the captured job details before generating documents.');
    const documentSettings = newGenerationSettings(job,await readDocumentSettings(browser));
    const reusable=run=>!retiredJobGeneration(run)&&(!managedTabs || run.provider === provider)&&(!['complete','invalid','stopped','attention'].includes(run.phase)||sameGenerationSelection(run.documentSettings,documentSettings));
    const jobRun=run=>run.jobId===jobId&&(!run.kind||run.kind==='documents');
    const existing = (await store.read()).runs.findLast(jobRun);
    if (managedTabs && existing && existing.provider !== provider && tracked(existing)) throw Error('Finish or stop the current AI run for this job before switching providers.');
    if (existing&&reusable(existing)) return open(existing.id);
    if (managedTabs && !(await tabCounts(provider)).idle) throw noManagedTab(provider);
    // A new run owns its preferences even if Settings changes before its reply.
    const [writingPrompts, limits] = await Promise.all([
      readWritingPrompts(browser),
      provider === 'deepseek' && !RESUME_TAB_OPTIONS.includes(tabLimit) ? readResumeParallelTabs(browser) : null,
    ]);
    const deepseekTabLimit = limits?.deepseek ?? tabLimit;
    const promptJob=await documentPromptJob(job);
    const { value } = await store.change(state => {
      const previous = state.runs.findLast(jobRun);
      if (previous&&reusable(previous)) return { run: previous, created: false };
      if (!managedTabs && provider === 'deepseek' && deepseekAtLimit(state.runs, id, deepseekTabLimit)) throw new Error(deepseekLimitMessage);
      const run = { id, jobId, kind:'documents', provider, documentSettings, selectedModules:[...documentSettings.selectedModules],
        enrichJob:false, documentContractVersion:DOCUMENT_CONTRACT_VERSION, outputFormat:'combined-json',
        inputSnapshot:structuredClone(promptJob.input), job:structuredClone(promptJob),
        prompt:generationInstructions(promptJob,documentSettings,writingPrompts), phase:'opening',
        tabId: null, url: providerUrl(requestChatUrl(job), provider, true),
        createdAt: now(), updatedAt: now(), lastSeenAt: null, sendIntentAt: null };
      state.runs.push(run); return { run, created: true };
    });
    notify();
    if (!value.created) return open(value.run.id);
    try { return summary(await provision(await get(id))); }
    catch (error) {
      if (error.code === 'managed-tab-unavailable') {
        await store.change(state => {
          state.runs = state.runs.filter(run => run.id !== id || run.tabId != null || run.sendIntentAt);
        });
        notify();
      }
      throw error;
    }
  }
  async function open(id, resume = false) {
    let run = await get(id);
    if (!run) throw new Error('This generation no longer exists.');
    if (retiredJobGeneration(run)) throw new Error('This run used retired JD analysis. Choose Generate documents to continue.');
    if (resume && unboundComposerRetry(run)) return summary(await provision(run));
    await availableJob(run.jobId);
    if (!resume && run.phase === 'opening' && run.tabId == null) return summary(run);
    return summary(await connectProvider(run, resume));
  }
  function validSender(sender, run) {
    try { return sender.id === browser.runtime.id && sender.frameId === 0 && sender.tab?.id === run.tabId &&
      typeof sender.documentId === 'string' && new URL(sender.url).origin === new URL(providerHome(run.provider)).origin; }
    catch { return false; }
  }
  async function attach(id, actorId, sender) {
    const run = await get(id);
    if (!run || !validSender(sender, run) || !await owned(run) || typeof actorId !== 'string' || !/^[\w-]{1,100}$/.test(actorId)) throw new Error('Unrecognized generation tab.');
    if (retiredJobGeneration(run)) return { done: true };
    await availableJob(run.jobId);
    if (['complete', 'invalid', 'stopped', 'validating'].includes(run.phase) || run.code === 'single-tab-paused') return { done: true };
    const tab = await browser.tabs.get(run.tabId);
    if (run.newChatPending || needsHome(run) && (tab.status === 'loading' || tab.pendingUrl || providerUrl(tab.url, run.provider) !== providerHome(run.provider))) {
      throw new Error('The new chat is still opening. Wait for its home page, then use Resume if needed.');
    }
    if (run.url && providerUrl(tab.url, run.provider, true) !== run.url) {
      await patch(id, latest => tracked(latest) && latest.tabId === run.tabId && latest.url === run.url &&
        latest.documentId === run.documentId && latest.actorId === run.actorId
        ? { phase: 'attention', trackingState: null, code: 'navigated', error: 'Return the AI tab to this job’s saved conversation before resuming.' } : null);
      throw new Error('The tab is no longer on this job’s conversation.');
    }
    const current = await patch(id, latest => !['complete', 'invalid', 'stopped', 'validating'].includes(latest.phase) && latest.code !== 'single-tab-paused'
      ? { documentId: sender.documentId, actorId, lastSeenAt: now(), trackingState: null,
          ...(latest.provider === 'chatgpt' && latest.sendIntentAt && !latest.sendDocumentId && latest.documentId ?
            {sendDocumentId: latest.documentId} : {}) } : null, Boolean(run.trackingState));
    if (['complete', 'invalid', 'stopped', 'validating'].includes(current.phase) || current.code === 'single-tab-paused') return { done: true };
    return { id, jobId: run.jobId, kind:run.kind,documentContractVersion:run.documentContractVersion,selectedModules:run.selectedModules,provider: run.provider, prompt: run.prompt, outputFormat: run.outputFormat, url: run.url,
      mode: !current.sendIntentAt && ['opening', 'preparing', 'waiting-login'].includes(current.phase) ? 'prepare' : 'observe',
      usesExistingTab: current.usesExistingTab === true,
      sendIntentAt: current.sendIntentAt, submittedAt: current.submittedAt, baseline: current.baseline,captureMode:current.captureMode,
      ...(current.provider === 'chatgpt' ? {
        sameSendDocument: current.sendDocumentId === sender.documentId,
        freshChatAtSend: current.freshChatAtSend ?? (current.usesExistingTab === false),
        clickConfirmed: Boolean((current.clickConfirmedAt || current.diagnostics?.dispatched) &&
          (current.url || current.sendDocumentId === sender.documentId)),
      } : {}),
      replyTimeoutMs: current.provider === 'chatgpt' ? chatGPTReplyTimeout : 300000 };
  }
  async function event(id, actorId, data, sender) {
    const original = await get(id);
    if (!original || !validSender(sender, original) || !await owned(original) || original.documentId !== sender.documentId || original.actorId !== actorId) throw new Error('The generation page changed.');
    if (retiredJobGeneration(original)) return { stopped: true, granted: false };
    await availableJob(original.jobId);
    // Chrome may retain the document's original sender.url after an SPA pushState.
    // Check the browser's current top-level URL as well as the bound document/actor.
    const tab = await browser.tabs.get(original.tabId);
    const currentUrl = providerUrl(tab.url, original.provider);
    const canCaptureWithoutLink = original.provider === 'chatgpt' && isChatGPTUnlinkedPage(tab.url) &&
      !tab.pendingUrl && tab.status !== 'loading';
    const sameActor = run => run.documentId === sender.documentId && run.actorId === actorId;
    const owns = run => sameActor(run) && !['stopped', 'complete', 'invalid', 'validating'].includes(run.phase) && run.code !== 'single-tab-paused';
    // Once DeepSeek enters attention, only an explicit Resume may take an
    // active slot again. A delayed phase receipt cannot revive that run after
    // another job started; an already-finished, bound result remains capturable.
    const canAdvance = run => owns(run) && (run.provider !== 'deepseek' || tracked(run));
    if (data.kind === 'authorize') {
      if (managedTabs && (await browser.storage.session.get(managedAiTabKey(tab.id)))[managedAiTabKey(tab.id)] !== original.provider) {
        return { granted: false };
      }
      let granted = false;
      const attempt = await patch(id, run => {
        const ready = ['preparing', 'waiting-login'].includes(run.phase) || run.provider === 'chatgpt' && run.phase === 'opening';
        if (!owns(run) || run.newChatPending || run.sendIntentAt || !ready || (!currentUrl && !canCaptureWithoutLink)) return null;
        if (tab.status === 'loading' || tab.pendingUrl || (run.url && currentUrl !== run.url) ||
            (needsHome(run) && currentUrl !== providerHome(run.provider))) return null;
        const baseline = data.baseline;
        if (!baseline || !['users', 'answers'].every(key => Number.isInteger(baseline[key]) && baseline[key] >= 0 && baseline[key] <= 100000 &&
          (run.usesExistingTab || baseline[key] === 0))) return null;
        granted = true;
        return { sendIntentAt: now(), sendDocumentId: sender.documentId, phase: 'sending', baseline,
          ...(run.provider === 'chatgpt' ? {freshChatAtSend: !run.usesExistingTab} : {}),
          error: '', code: '', lastSeenAt: now(), trackingState: null };
      });
      return { granted, ...(granted && attempt.provider === 'chatgpt' ? {sendIntentAt: attempt.sendIntentAt} : {}) };
    }
    const url = providerUrl(data.url, original.provider, true);
    const moved = original.url && currentUrl !== original.url;
    if (!owns(original) && !(original.phase === 'stopped' && data.kind === 'error' && data.unsentIntentAt)) return { stopped: true };
    if (data.kind === 'error') {
      if (!moved && url && url !== currentUrl) throw new Error('Conversation URL does not match the tab.');
      let retry = false;
      const saved = await patch(id, run => {
        // Only the actor that received this intent can release it after a known
        // pre-click failure. A lost grant or click receipt still requires observation.
        const unsent = run.provider === 'chatgpt' && sameActor(run) && run.sendDocumentId === sender.documentId &&
          run.sendIntentAt && data.unsentIntentAt === run.sendIntentAt && data.diagnostics?.dispatched === false &&
          !run.submittedAt && !run.clickConfirmedAt && run.diagnostics?.dispatched !== true;
        const mismatch = unsent && data.code === composerMismatch;
        const release = unsent ? {sendIntentAt: null, sendDocumentId: null,
          ...(mismatch ? {failedComposerDocuments: [...new Set([...(run.failedComposerDocuments || []), sender.documentId])]} : {}),
        } : {};
        if (!owns(run)) return unsent && run.phase === 'stopped' ? release : null;
        if (moved) return {...release, phase: 'attention', code: 'navigated', error: 'The AI tab moved away from the saved conversation. Return to it and use Resume.'};
        const details = {...diagnosticUpdate(data.diagnostics), ...(url ? {url} : {})};
        if (mismatch && !run.composerRetried) {
          retry = true;
          return {...release, ...details, composerRetried: true, phase: 'opening', tabId: null, documentId: null, actorId: null,
            lastSeenAt: null, newChatPending: false, trackingState: null, code: '', error: ''};
        }
        if (!unsent && run.provider !== 'deepseek' && run.sendIntentAt && ['connection', 'transport-disconnected'].includes(data.code)) {
          return {trackingState: 'reconnecting', ...details};
        }
        return {...release, phase: 'attention', trackingState: null, ...details,
          error: String(data.message || 'Open the AI tab to inspect this run.').slice(0, 500), code: String(data.code || 'page-error').slice(0, 60)};
      });
      if (retry && unboundComposerRetry(saved)) await provision(saved).catch(() => {});
      return { ok: true };
    }
    if (moved) throw new Error('The tab moved away from the saved conversation.');
    if (url && url !== currentUrl) throw new Error('Conversation URL does not match the tab.');
    if(data.kind==='anchor'){
      if(original.outputFormat!=='combined-json'||original.baseline||!Number.isSafeInteger(data.baseline?.users)||data.baseline.users<0||!Number.isSafeInteger(data.baseline?.answers)||data.baseline.answers<0)throw Error('Invalid prompt anchor.');
      await patch(id,run=>owns(run)&&!run.baseline?{baseline:data.baseline}:null);return {ok:true};
    }
    if (data.kind === 'heartbeat') { await patch(id, run => owns(run) ? { lastSeenAt: now(), trackingState: null, ...diagnosticUpdate(data.diagnostics) } : null, Boolean(data.diagnostics || original.trackingState)); return { ok: true }; }
    if (data.kind === 'observed') {
      if ((!url && !canCaptureWithoutLink) || data.marker !== runMarker(original.id)) throw new Error('No matching posted prompt was observed in this conversation.');
      await patch(id, run => canAdvance(run) ? { phase: 'submitted', ...(url ? { url } : {}), sendIntentAt: run.sendIntentAt || now(),
        sendDocumentId: run.sendDocumentId || sender.documentId, submittedAt: run.submittedAt || now(),
        submissionSource: run.sendIntentAt ? run.submissionSource || 'extension' : 'observed', error: '', code: '', lastSeenAt: now(), trackingState: null } : null);
    } else if (data.kind === 'phase') {
      const phases = original.sendIntentAt ? ['submitted', 'generating'] : ['preparing', 'waiting-login'];
      if (!phases.includes(data.phase)) throw new Error('Invalid generation phase.');
      await patch(id, run => canAdvance(run) ? { phase: data.phase, ...(url ? { url } : {}), lastSeenAt: now(), trackingState: null,
        ...diagnosticUpdate(data.diagnostics),
        ...(run.provider === 'chatgpt' && data.phase === 'submitted' && data.diagnostics?.dispatched === true ?
          {clickConfirmedAt: run.clickConfirmedAt || now()} : {}),
        ...(data.phase === 'submitted' && !run.submittedAt ? { submittedAt: now() } : {}) } : null);
    } else if (data.kind === 'result') {
      const sameTemporaryChat = !original.url && canCaptureWithoutLink && original.sendDocumentId === sender.documentId &&
        (data.diagnostics?.userMatched === true ||
          data.diagnostics?.receiptMatched === true && (original.clickConfirmedAt || original.diagnostics?.dispatched));
      if (!original.sendIntentAt || !original.submittedAt || (!url && !sameTemporaryChat) ||
          typeof data.raw !== 'string' || !data.raw.trim() || data.raw.length > 500000) {
        throw new Error('No complete reply is bound to this run.');
      }
      await patch(id, run => owns(run) ? { phase: 'validating', trackingState: null, raw: data.raw, ...diagnosticUpdate(data.diagnostics), ...(url ? { url } : {}), capturedAt: now() } : null);
      await finalize(id);
    } else throw new Error('Unknown generation event.');
    return { ok: true };
  }
  function finalize(id) {
    if(finalizing.has(id))return finalizing.get(id);
    const work=finalizeResult(id).finally(()=>{if(finalizing.get(id)===work)finalizing.delete(id);});
    finalizing.set(id,work);return work;
  }
  async function finalizeResult(id) {
    const run = await get(id);
    if (run?.phase !== 'validating' || retiredJobGeneration(run)) return;
    let result, error, rejection, updatedJob, completedNow = false;
    try {
      result = validateGeneration(run.raw, run.job, run.id, run.outputFormat, {...run.documentSettings,...run.selectedModules?{selectedModules:run.selectedModules}:{}}, {
        requireJob: run.enrichJob === true, contractVersion: run.documentContractVersion, repairTrailingBrace: true,
      });
      const fields = result.job || result.document?.salary ? jobCardFields(result) : {};
      if (Object.keys(fields).length) {
        const saved = await jobs.change(state => applyGeneratedJobMetadata(state, run, fields, now()));
        updatedJob = saved.value;
        if (typeof BroadcastChannel === 'function') { const channel = new BroadcastChannel('ai-agent-resume-queue'); channel.postMessage('changed'); channel.close(); }
      }
    } catch (failure) { error = failure.message; rejection = failure.code==='APPLICATION_REJECTED'; }
    const saved = await patch(id, current => {
      if (current.phase !== 'validating') return null;
      completedNow = !error;
      const needsDelivery = completedNow && (!current.downloads || (current.captureRevision || 0) > (current.downloads.captureRevision || 0));
      return { phase: error ? 'invalid' : 'complete', trackingState: null, result: result || null,
        ...(needsDelivery ? {downloads: {state: 'pending', resetAfterDelivery: !current.manualResult && Boolean(result?.resume) && current.documentSettings?.includeResume !== false && Boolean(current.sendIntentAt) && current.submissionSource !== 'observed' && Number.isInteger(current.tabId), captureRevision: current.captureRevision || 0, files: [], errors: []}} : {}),
        ...(updatedJob ? { job: updatedJob, jobDetailsUpdatedAt: updatedJob.jobDetailsUpdatedAt } : {}), error: error || '', rejected:!!rejection, finishedAt: now() };
    });
    // Post-capture actions cannot change document validity or delay the reply
    // acknowledgment. The consumer owns its persistent duplicate-download guard.
    if (completedNow) void Promise.resolve().then(() => onComplete(saved)).catch(() => {});
  }
  async function trackingState(run, value) {
    let changed = false;
    const current = await patch(run.id, latest => {
      // A newer heartbeat, completion, Stop or rebinding wins over a late probe.
      if (disposed || !tracked(latest) || latest.tabId !== run.tabId ||
          (latest.lastSeenAt || 0) > (run.lastSeenAt || 0) || latest.trackingState === value) return null;
      changed = true; return { trackingState: value };
    }, false);
    if (changed) notify();
    return current;
  }
  async function sameSubmittedChatGPTDocument(run, tab) {
    const documentId = run.sendDocumentId || run.documentId;
    return Boolean(run.sendIntentAt && documentId && (isChatGPTUnlinkedPage(tab.url) || providerUrl(tab.url, 'chatgpt', true)) &&
      (await inspectProviderTab(tab, 'chatgpt', browser)).documentId === documentId);
  }
  async function recoverChatGPTBinding(run, tab) {
    if (!run.sendIntentAt) return false;
    const recovered = run.url ? providerUrl(tab.url, 'chatgpt', true) === run.url :
      await sameSubmittedChatGPTDocument(run, tab);
    if (!recovered) return false;
    return selectChatGPTTab(browser, async () => {
      const latest = await get(run.id);
      if (!tracked(latest) || latest.tabId !== tab.id || latest.url !== run.url) return false;
      const currentTab = await browser.tabs.get(tab.id);
      if (currentTab.url !== tab.url || currentTab.pendingUrl || currentTab.status === 'loading') return false;
      const key = tabKey(tab.id);
      const owner = (await browser.storage.session.get(key))[key];
      if (owner) return owner === run.id;
      const reservations = await chatGPTReservations(browser, await summaries(), run.id);
      if (reservations.tabs.has(tab.id) || reservations.conversations.has(run.url)) return false;
      await browser.storage.session.set({[key]: run.id});
      return true;
    });
  }
  async function checkTracking(run, { force = false, prepare = false } = {}) {
    if (disposed || !tracked(run) || !Number.isInteger(run.tabId)) return;
    if (run.provider === 'deepseek') {
      // Report a dead observer without restarting it, moving tabs, or sending.
      // Explicit Resume can recover an unavailable DeepSeek conversation.
      if (now() - (run.lastSeenAt || run.sendIntentAt || run.createdAt) >= trackingStaleMs) await trackingState(run, 'suspended');
      return;
    }
    if (recovering.has(run.id)) return recovering.get(run.id);
    const task = (async () => {
      try {
        const tab = await bounded(browser.tabs.get(run.tabId));
        const current = await get(run.id);
        if (disposed || !tracked(current) || current.tabId !== run.tabId) return;
        run = current;
        if (tab.frozen || tab.discarded) {
          await trackingState(run, 'suspended'); return;
        }
        if (tab.status === 'loading' || tab.pendingUrl) {
          if (run.sendIntentAt) await trackingState(run, 'reconnecting');
          return;
        }
        if (!tab.url?.startsWith(providerHome(run.provider)) || run.url && providerUrl(tab.url, run.provider, true) !== run.url) {
          // Never navigate an existing tab or redirect a submitted job during recovery.
          await trackingState(run, 'suspended'); return;
        }
        if (!await bounded(owned(run))) {
          if (!await recoverChatGPTBinding(run, tab)) {
            await trackingState(run, 'suspended'); return;
          }
          force = true;
          run = await trackingState(run, 'reconnecting');
        }
        if (run.newChatPending && providerUrl(tab.url, run.provider) === (run.url || providerHome(run.provider))) {
          run = await patch(run.id, latest => latest.tabId === tab.id && tracked(latest) ? {newChatPending: false} : null);
        }
        const stale = now() - (run.lastSeenAt || run.sendIntentAt || run.createdAt) >= trackingStaleMs;
        if (!force && !stale && !run.trackingState) return;
        if (!run.sendIntentAt && !prepare) {
          if (stale) await trackingState(run, 'suspended');
          return;
        }
        const lastAttempt = recoveryAttempts.get(run.id) || 0;
        if (!force && lastAttempt && now() - lastAttempt < recoveryRetryMs) return;
        recoveryAttempts.set(run.id, now());
        if (stale || run.trackingState) run = await trackingState(run, 'reconnecting');
        if (!tracked(run)) return;
        await inject(run, { observeOnly: !prepare });
      } catch {
        await trackingState(run, 'reconnecting').catch(() => {});
      }
    })();
    recovering.set(run.id, task);
    try { await task; } finally { if (recovering.get(run.id) === task) recovering.delete(run.id); }
  }
  async function health({ tabId = null, force = false, prepare = false, provider = null } = {}) {
    if (disposed) return;
    const pending = (await summaries()).filter(run => tracked(run) && (!provider || provider === run.provider) && (tabId == null || run.tabId === tabId));
    // A hung renderer must not prevent other jobs from reporting or recovering.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
      while (next < pending.length && !disposed) await checkTracking(pending[next++], { force, prepare });
    }));
  }
  async function list({ health: checkHealth = false } = {}) {
    const runs = await summaries();
    const retired = runs.filter(run => retiredJobGeneration(run) && !['complete','invalid','stopped'].includes(run.phase));
    for (const run of retired) await stop(run.id);
    for (const run of runs) if (run.phase === 'validating') await finalize(run.id);
    if (checkHealth) await health();
    return (checkHealth || retired.length || runs.some(run=>run.phase==='validating') ? await summaries() : runs).filter(run => run.kind !== 'document-export' || run.downloads?.duplicateCompany);
  }
  async function reconnect({chatGPTOnly = false} = {}) {
    await list();
    await store.change(state => {
      for (const [index, run] of state.runs.entries()) {
        if (run.provider === 'chatgpt' && run.url && isChatGPTUnlinkedPage(run.url)) {
          state.runs[index] = {...run, url: null};
        }
      }
      for(let index=0;index<state.runs.length;index++){const run=state.runs[index];if((!chatGPTOnly||run.provider==='chatgpt')&&(run.manualPrompt||run.manualAnswer)&&!['complete','invalid','stopped'].includes(run.phase)){const {manualPrompt,manualAnswer,initialClipboardHash,promptCopied,...current}=run;state.runs[index]={...current,phase:'attention',code:'retired-copy-mode',error:'This run used a retired copy mode. Use Resume to continue in its saved chat.',updatedAt:now()};}}
    });
    if (!chatGPTOnly) await reconnectDeepseek();
    const retries = (await summaries()).filter(run => !retiredJobGeneration(run) && unboundComposerRetry(run));
    await Promise.all(retries.map(run => provision(run).catch(() => {})));
    await health({ force: true, prepare: true, ...(chatGPTOnly ? {provider: 'chatgpt'} : {}) });
  }
  async function reconnectDeepseek(tabId = null) {
    const runs = (await summaries()).filter(run => run.provider === 'deepseek' && tracked(run) &&
      Number.isInteger(run.tabId) && (tabId == null || run.tabId === tabId));
    await Promise.all(runs.map(async run => {
      try { await inject(run); }
      catch {
        await patch(run.id, current => tracked(current) && current.tabId === run.tabId &&
          current.documentId === run.documentId && current.actorId === run.actorId && (current.lastSeenAt || 0) <= (run.lastSeenAt || 0)
          ? { phase: 'attention', trackingState: null, code: 'disconnected', error: 'The DeepSeek tab is unavailable. Open it and use Resume to continue checking this run.' } : null);
      }
    }));
  }
  async function stop(id) {
    const run = await patch(id, current => ['complete', 'invalid'].includes(current.phase) ? null : { phase: 'stopped', trackingState: null, error: '', code: '' });
    if (run.tabId != null) void browser.tabs.sendMessage(run.tabId, { type: 'generation.stop', id }).catch(() => {});
    return summary(run);
  }
  async function importResult(jobId,payload={}){
    const current=await availableJob(jobId),source=payload.runId?await get(payload.runId):null;
    if(payload.runId&&!source)throw Error('This generation no longer exists. Reopen Manual retrieval.');
    if(current.updatedAt!==payload.expectedUpdatedAt||payload.expectedRevision!==undefined&&current.canonicalRevision!==payload.expectedRevision)throw Error('This job changed in another view. Reopen Manual retrieval before saving.');
    const chatUrl = typeof payload.chatUrl === 'string' && savedChatUrl(payload.chatUrl.trim());
    if (!chatUrl) throw Error('Enter a valid ChatGPT or DeepSeek conversation URL.');
    const context=manualRetrievalContext(current,source,payload.selectedModules);
    const result=validateManualRetrieval(payload.json,context),id=uuid();
    const deliverySettings=await readDocumentDeliverySettings(browser,source?.documentSettings);
    // Validate before stopping an observer or writing anything. All selected
    // sections commit together, preserving unselected saved documents.
    if(source&&runningPhases.includes(source.phase))await stop(source.id);
    const queue=createJobQueue({store:jobs,channel:null});let savedJob;
    try{await queue.ready;savedJob=await queue.saveRetrievedDocuments(jobId,{result,settings:context.settings,expectedUpdatedAt:payload.expectedUpdatedAt,expectedRevision:payload.expectedRevision,generationId:id,sourceUrl:chatUrl});}
    finally{queue.dispose();}
    const provider=chatProviderForUrl(chatUrl);
    const timestamp=now(),run={id,jobId,kind:'documents',provider,phase:'complete',manualResult:true,
      documentContractVersion:context.contractVersion,documentSettings:{...context.settings,autoDownload:deliverySettings.autoDownload,autoPreview:deliverySettings.autoPreview,formats:deliverySettings.formats},selectedModules:[...context.settings.selectedModules],
      inputSnapshot:structuredClone(context.request.input),job:savedJob,prompt:source?.prompt||'',url:chatUrl,
      tabId:savedChatUrl(source?.url) === chatUrl ? source?.tabId ?? null : null,sendIntentAt:source?.sendIntentAt??null,submittedAt:source?.submittedAt??null,baseline:source?.baseline,
      outputFormat:'combined-json',raw:payload.json,result,sourceRunId:source?.id??null,submissionSource:'manual-paste',
      createdAt:timestamp,updatedAt:timestamp,capturedAt:timestamp,finishedAt:timestamp,error:'',downloads:{state:'pending',savedAt:timestamp,files:[],errors:[]}};
    await store.change(state=>{state.runs.push(run);return run;});notify();
    // The result is already saved atomically. Export in the background so PDF
    // rendering cannot hold the editor open or turn a saved result into a failure.
    void Promise.resolve().then(()=>onComplete(run)).catch(()=>{});
    return summary(run);
  }
  async function refetch(id) {
    const run=await get(id);
    if(!run) throw new Error('This generation no longer exists.');
    if(retiredJobGeneration(run)) throw new Error('This run used retired JD analysis. Choose Generate documents to continue.');
    if(!run.sendIntentAt) throw new Error('No submission attempt was recorded. Open the AI tab and use Resume to prepare this job first.');
    // Reveal the bound conversation even when another queued run prevents a
    // fresh capture. Opening the chat must not resend or mutate this request.
    const linkedTab=run.tabId!=null?await browser.tabs.get(run.tabId).catch(()=>null):null;
    if(linkedTab&&providerUrl(tabUrl(linkedTab),run.provider,true)===(providerUrl(run.url,run.provider,true)||providerHome(run.provider)))await focusProviderTab(linkedTab,browser);
    const runs=(await store.read()).runs;
    if(runs.some(other=>other.id!==id&&!retiredJobGeneration(other)&&(runningPhases.includes(other.phase)||other.phase==='validating'))) throw new Error('Wait for the automatic queue to finish before fetching this result again.');
    const currentJob=await availableJob(run.jobId);
    const sameJob=['company','role','description','url'].every(key=>currentJob.input?.job?.[key]===run.job.input?.job?.[key]);
    if(run.tabId!=null) await browser.tabs.sendMessage(run.tabId,{type:'generation.stop',id}).catch(()=>{});
    await patch(id,()=>({phase:'submitted',trackingState:null,error:'',code:'',actorId:null,documentId:null,
      ...(run.provider==='chatgpt'&&run.documentId&&!run.sendDocumentId?{sendDocumentId:run.documentId}:{}),
      ...sameJob?{job:{...run.job,updatedAt:currentJob.updatedAt,canonicalRevision:currentJob.canonicalRevision}}:{},
      captureMode:'latest-json',captureRevision:(run.captureRevision||0)+1}));
    return open(id,true);
  }
  const onUpdated = (tabId, info) => {
    if (info.status === 'complete') void reconnectDeepseek(tabId).catch(() => {});
    if (info.status === 'complete' || 'frozen' in info || 'discarded' in info) {
      void health({ tabId, force: true, prepare: info.status === 'complete' }).catch(() => {});
    }
  };
  const onActivated = ({ tabId }) => { void health({ tabId, force: true }).catch(() => {}); };
  const onRemoved = tabId => { void store.read().then(async ({ runs }) => {
    await browser.storage.session.remove(tabKey(tabId));
    if (managedTabs) await browser.storage.session.remove(managedAiTabKey(tabId));
    const affected = runs.filter(run => run.tabId === tabId && tracked(run));
    for (const run of affected) await patch(run.id, current => tracked(current) && current.tabId === tabId ? { phase: 'attention', trackingState: null, code: 'tab-closed', error: 'The AI tab was closed. Resume will check the saved conversation without resending.' } : null);
    if (affected.length) await onTabClosed();
  }).catch(() => {}); };
  browser.tabs.onUpdated.addListener(onUpdated); browser.tabs.onRemoved.addListener(onRemoved); browser.tabs.onActivated?.addListener(onActivated);
  return { start, copyPrompt, importResult, open, refetch, attach, event, list, reconnect, health, stop,
    tabCounts, changeManagedTabs, registerableTabs, resetDeliveredTab,
    async read(id) { const run = await get(id); if (!run) throw new Error('Run not found.'); const { job, prompt, ...value } = run; return value; },
    dispose() { disposed = true; browser.tabs.onUpdated.removeListener(onUpdated); browser.tabs.onRemoved.removeListener(onRemoved); browser.tabs.onActivated?.removeListener(onActivated); } };
}
