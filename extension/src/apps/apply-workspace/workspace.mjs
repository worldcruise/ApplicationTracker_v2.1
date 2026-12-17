import { openRegisteredConversationTab } from '../../platform/provider-chat/ai-tabs.mjs';
import { chatProviderForUrl } from '../../platform/provider-chat/saved-chat.mjs';
import { connectTrackerWorkspace } from '../../modules/autofill/tracker-workspace.mjs';
import { createJobQueue } from '../../modules/job-queue/job-queue.mjs';
import { createGenerationClient } from '../../modules/document-generation/generation-client.mjs';
import { mountAiTabMonitor } from '../../modules/document-generation/ai-tab-monitor.mjs';
import { mountExportFolderConnection } from '../../modules/document-delivery/export-folder-connection.js';
import { openApplicationTabs } from '../../modules/autofill/apply-tabs.mjs';
import { createStudio } from '../../modules/document-generation/studio.mjs';
import { openDashboard } from '../navigation/dock.js';
import { renderIcons } from './icons.mjs';
import { createBrowserTabs } from '../../platform/chrome/browser-tabs.mjs';
import { connectKeywordPreferences } from '../../modules/job-capture/keyword-preferences.mjs';
import { createPageHighlights } from '../../modules/job-capture/page-highlights.mjs';
import { createWorkspaceShortcuts } from './workspace-shortcuts.mjs';
import { connectGenerationProvider } from '../../platform/provider-chat/chat-providers.mjs';
import {createDockState} from '../../platform/chrome/dock-state.js';

const q = selector => document.querySelector(selector);
renderIcons();
const tabMonitor = mountAiTabMonitor([...document.querySelectorAll('[data-ai-tab-monitor]')]);
const folderConnection = mountExportFolderConnection([...document.querySelectorAll('.export-folder-connection')]);
const remembered=createDockState({browser:chrome,scope:'apply',windowId:Number(new URL(location.href).searchParams.get('windowId'))||undefined});
let restoringWorkspace=true,explicitNavigation=false;
document.addEventListener('click',event=>{if(restoringWorkspace&&event.target.closest('#apply-tab,#results-tab,#job-tab'))explicitNavigation=true;},true);
function rememberWorkspace(patch={}){if(restoringWorkspace)return;void remembered.patch({...studio.viewState(),panel:studioPanel,positions:{...studioPositions,[studioPanel]:studioScroll.scrollTop},...patch}).catch(()=>{});}

// Each panel remains mounted.
function bindTabs(entries, onSelect, onBeforeSelect) {
  function select(id) {
    onBeforeSelect?.(id);
    const known = entries.some(entry => entry.id === id);
    for (const entry of entries) {
      const selected = entry.id === id;
      entry.tab.setAttribute('aria-selected', String(selected));
      entry.tab.tabIndex = selected || (!known && entry === entries[0]) ? 0 : -1;
      entry.panel.hidden = !selected;
    }
    onSelect?.(id);
  }
  entries.forEach((entry, index) => {
    entry.tab.addEventListener('click', () => select(entry.id));
    entry.tab.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      let target;
      if (offset) target = entries[(index + offset + entries.length) % entries.length];
      if (event.key === 'Home') target = entries[0];
      if (event.key === 'End') target = entries.at(-1);
      if (!target) return;
      event.preventDefault();
      select(target.id);
      target.tab.focus();
    });
  });
  return select;
}

const providerSettings = connectGenerationProvider({ onChange: tabMonitor.setProvider });
const studioScroll = q('#studio-scroll');
const studioPositions = { job: 0, results: 0, apply: 0 };
let studioPanel = 'apply';
const selectStudioTab = bindTabs([
  { id: 'apply', tab: q('#apply-tab'), panel: q('#apply-panel') },
  { id: 'results', tab: q('#results-tab'), panel: q('#results-panel') },
  { id: 'job', tab: q('#job-tab'), panel: q('#job-panel') }
], id => {

  studioScroll.scrollTop = studioPositions[id];
  q('#job-actions').hidden = id !== 'job';
  q('#results-actions').hidden = id !== 'results';
  q('#apply-actions').hidden = id !== 'apply';
  if (id === 'results') void tabMonitor.refresh();
  if (id === 'apply' || id === 'results') void folderConnection.refresh();
  rememberWorkspace({panel:id});
}, id => {
  if (!q('#studio-content').hidden) studioPositions[studioPanel] = studioScroll.scrollTop;
  studioPanel = id;
});

const dialogFocus = new WeakMap();
function openDialog(id) {
  const dialog = document.getElementById(id);
  dialogFocus.set(dialog, document.activeElement);
  dialog.showModal();
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', event => {
    const rect = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
  });
  dialog.addEventListener('close', () => dialogFocus.get(dialog)?.focus({ preventScroll: true }));
}
for (const button of document.querySelectorAll('[data-close-dialog]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

let browserTabs;
let browserWindowId;
const queue = createJobQueue();
const updateFolderCandidate = ({ profiles }) => folderConnection.setCandidate(profiles[0]?.id ?? null);
const stopFolderWatch = queue.subscribe(updateFolderCandidate);
const generations = createGenerationClient();
let currentTabUrl;
const studio = createStudio({
  queue,
  generations,
  openProfileSettings: () => {
    if (window.parent === window) return openDashboard('/settings/profile');
    const nonce = new URL(location.href).searchParams.get('nonce');
    window.parent.postMessage({type:'ai-apply.open-profile',nonce},chrome.runtime.getURL('').slice(0,-1));
  },
  onApplySelection:request=>rememberWorkspace({jobId:request?.id||null}),
  getChatProvider: providerSettings.current,
  openApplication: async request => {
    const windowId=browserWindowId||(await chrome.windows.getCurrent()).id;
    const state=await chrome.runtime.sendMessage({type:'ai-apply.autofill',operation:'DOCK_APPLY_STATE',payload:{windowId}});
    const result=await openApplicationTabs({jobUrl:request.input.job.url,jobId:request.id,session:state?.value?.run,windowId});
    const reply=await chrome.runtime.sendMessage({type:'ai-apply.autofill',operation:'DOCK_APPLY_TRACK',payload:{jobId:request.id,tabId:result.jobTab.id,windowId:result.jobTab.windowId}});
    if(!reply?.ok)throw Error(reply?.error||'Application tracking could not start.');
    return result;
  },
  openDialog,
  showStudio: selectStudioTab,
  showChat: url => { void (async()=>{const windowId=Number(new URL(location.href).searchParams.get('windowId'))||(await chrome.windows.getCurrent()).id;await openRegisteredConversationTab(chatProviderForUrl(url), { url, windowId });})().catch(error => studio.chatError(error.message)); },
  getCurrentChat: () => currentTabUrl,
  moveTab: direction => browserTabs?.move(direction)
});
const pageHighlights = createPageHighlights();
connectKeywordPreferences({ onChange: pageHighlights.update });
browserTabs = createBrowserTabs({
  onChange: value => { browserWindowId = value.windowId; currentTabUrl = value.url; studio.updateTabs(value); pageHighlights.setTarget(value); },
  onError: studio.tabError
});
async function readFromShortcut() {
  await browserTabs.ready;
  if (!Number.isInteger(browserWindowId)) return;
  try {
    await queue.ready;
    if (!queue.snapshot().profiles.length) return;
    // A development tab showing index.html must not consume the dock's command.
    if (window===window.top && await chrome.tabs.getCurrent()) return;
    const response = await chrome.runtime.sendMessage({ type: 'job.read-command.take', windowId: browserWindowId });
    if (!response?.request) return;
    explicitNavigation=true;
    await browserTabs.refresh();

    selectStudioTab('job');
    // Retain the shortcut's source tab if the user switches while opening.
    await studio.readPage(response.request.tabId);
  } catch (error) { studio.tabError(error.message || 'Could not read this job page.'); }
}
function onReadRequested(message, sender) {
  if (sender.id === chrome.runtime.id && message?.type === 'job.read-requested' &&
      message.windowId === browserWindowId) void readFromShortcut();
}
chrome.runtime.onMessage.addListener(onReadRequested);
void readFromShortcut();
window.addEventListener('pagehide', () => {
  browserTabs.dispose();
  chrome.runtime.onMessage.removeListener(onReadRequested);
  workspaceShortcuts.dispose();
});

const workspaceShortcuts = createWorkspaceShortcuts({ selectQueue: () => selectStudioTab('results'), selectJob: () => selectStudioTab('job') });
window.addEventListener('pagehide', () => {
  stopFolderWatch();
  folderConnection.close();
  queue.dispose();
  generations.dispose();
}, { once: true });

const restoredWorkspace=Promise.all([studio.ready,browserTabs.ready,remembered.ready]).then(([, ,saved])=>{
  if(!explicitNavigation){studio.restoreViewState(saved);for(const panel of ['job','results','apply'])if(Number.isFinite(saved.positions?.[panel]))studioPositions[panel]=Math.max(0,saved.positions[panel]);selectStudioTab(saved.panel==='job'?'job':'apply');}
  restoringWorkspace=false;rememberWorkspace();
});
for(const id of ['queue-search','queue-filter'])q('#'+id).addEventListener(id==='queue-search'?'input':'change',()=>rememberWorkspace());
let scrollSave;
studioScroll.addEventListener('scroll',()=>{clearTimeout(scrollSave);scrollSave=setTimeout(()=>rememberWorkspace(),120);},{passive:true});
window.addEventListener('pagehide',()=>{clearTimeout(scrollSave);rememberWorkspace();},{once:true});
connectTrackerWorkspace({studio,queue,selectStudioTab,restoreState:()=>restoredWorkspace});
