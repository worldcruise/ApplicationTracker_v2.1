import {readWorkspaceSummary,WORKSPACE_KEYS} from './workspace-summary.js';
import {studioStorage} from '../../platform/chrome/storage.js';
import { countApplicationsToday } from './reference-dashboard-data.js';
import { safeJobUrl } from '../job-capture/job-url.js';
import { normalizeDailyGoal } from './web-dashboard-data.js';
import { openDashboard, openStudioPreview } from '../../apps/navigation/dock.js';
import {appIconUrl} from '../../apps/navigation/branding.js';
import {withRequestDeadline} from '../../platform/chrome/request-deadline.js';
import { JOB_BOARDS, readBoardUrls } from '../job-capture/job-boards.js';

export function mountReferenceDashboard(root, browser = globalThis.chrome, { onDashboard, onApplications, onApply, onBrowse, onProfileChange, privateStorage=studioStorage } = {}) {
  const document=root.ownerDocument;
  let alive = true, revision = 0, profileRevision = 0, profileStatus = 'loading';
  const pending = new Set();
  root.querySelector('.rd-queue-summary')?.remove();
  root.querySelectorAll('.rd-action-count').forEach(badge=>badge.remove());
  const logo=document.createElement('img');logo.src=appIconUrl(browser);logo.alt='';logo.width=logo.height=32;root.querySelector('.rd-logo').replaceChildren(logo);
  for(const [selector,action,label]of [['.rd-stat-resume','Job Queues','Open pending job queue'],['.rd-stat-applications','Applications','Open applications']]){
    const previous=root.querySelector(selector);if(previous.tagName!=='BUTTON'){const button=document.createElement('button');button.type='button';button.className=previous.className;button.dataset.action=action;button.setAttribute('aria-label',label);button.append(...previous.childNodes);previous.replaceWith(button);}
  }

  const feedback = root.querySelector('#rd-feedback');
  const browseMenu = root.querySelector('.rd-browse');
  const boardItems = JOB_BOARDS.map(board => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rd-browse-board';
    button.dataset.jobBoard = board.id;
    button.textContent = board.name;
    return button;
  });
  browseMenu.querySelector('.rd-browse-boards').replaceChildren(...boardItems);
  const browseToggle = browseMenu.querySelector('summary');
  const jobButtons = new Set([...boardItems, ...root.querySelectorAll('[data-action="Apply to Job"], [data-action="Resume Studio"], [data-action="Applications"], [data-action="Job Queues"]')]);
  const profileSetup = root.querySelector('#rd-profile-setup');
  const goalRow = root.querySelector('#rd-goal');
  const goalProgress = root.querySelector('#rd-goal-progress');
  const goalCount = root.querySelector('#rd-goal-count');
  const show = message => { if (alive) { feedback.textContent = message; feedback.hidden = !message; } };
  async function request(operation, payload = {}) {
    const reply = await withRequestDeadline(browser.runtime.sendMessage({ version: 1, operation, requestId: crypto.randomUUID(), payload }));
    if (!reply?.ok) throw new Error(reply?.error?.message || 'The dashboard could not load. Please refresh.');
    return reply.result;
  }
  function setProfile(status, candidate = null) {
    profileStatus = status;
    const available = status === 'ready';
    for (const button of jobButtons) button.disabled = !available || pending.has(button);
    browseToggle.setAttribute('aria-disabled', String(!available));
    browseToggle.tabIndex = available ? 0 : -1;
    if (!available) browseMenu.open = false;
    profileSetup.hidden = status !== 'missing';
    if (status === 'loading') return;
    const name = candidate?.document?.candidate?.name || (available ? 'Profile' : 'Create your profile');
    root.querySelector('#rd-name').textContent = name;
    const avatar = root.querySelector('#rd-avatar');
    if (avatar) {
      avatar.textContent = available ? name.charAt(0).toUpperCase() : '–';
      avatar.title = avatar.tagName === 'BUTTON' ? 'Profile settings · ' + name : name;
      avatar.setAttribute('aria-label', avatar.title);
    }
    onProfileChange?.(available);
  }
  function markProfileMissing() {
    if (!alive) return;
    profileRevision++;
    setProfile('missing');
  }
  async function refreshProfile() {
    const current = ++profileRevision;
    try {
      const { candidate } = await request('DASHBOARD_STATE');
      if (alive && current === profileRevision) setProfile(candidate?.id ? 'ready' : 'missing', candidate);
    } catch (error) {
      if (!alive || current !== profileRevision) return;
      if (profileStatus === 'loading') setProfile('unavailable');
      show(error.message);
    }
  }
  async function refreshStats(refreshCloud) {
    const current = ++revision;
    try {
      const [saved, summary] = await Promise.all([
        browser.storage.local.get(['appliedList', 'dailyGoal']),
        readWorkspaceSummary(browser,{refreshCloud}).catch(()=>null),
      ]);
      if (!alive || current !== revision) return;
      const queueTile=root.querySelector('.rd-stat-resume');
      queueTile.querySelector('strong').textContent=summary?String(summary.queue.total):'—';
      queueTile.title=summary?`${summary.queue.total} jobs waiting in your queue`:'Refresh the dashboard to reload Job Queues';
      const cloudApplications = summary?.applications.filter(record => record.readOnly);
      const applicationsToday = countApplicationsToday(saved.appliedList, cloudApplications);
      root.querySelector('.rd-stat-applications strong').textContent = String(applicationsToday);
      const goal = normalizeDailyGoal(saved.dailyGoal) ?? 10;
      goalCount.textContent = `${applicationsToday}/${goal}`;
      goalProgress.max = goal;
      goalProgress.value = Math.min(applicationsToday, goal);
      goalProgress.setAttribute('aria-valuetext', `${applicationsToday} of ${goal} applications`);
      goalRow.hidden = false;
      if(summary?.cloudError)show(summary.cloudError);
    } catch (error) { if (alive && current === revision) show(error.message); }
  }
  function refresh(refreshCloud = false) {
    void refreshStats(refreshCloud);
    return refreshProfile();
  }
  async function click(event) {
    if (event.target.closest('#job-records-design,#apply-ready-queue-design,#dock-meetings,#dock-browse-jobs')) return;
    if (profileStatus !== 'ready' && event.target.closest('.rd-action-browse')) { event.preventDefault(); return; }
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || button.disabled) return;
    if (button.id === 'rd-refresh') { root.querySelectorAll('button[aria-pressed]').forEach(item => item.setAttribute('aria-pressed', 'false')); show(''); await refresh(true); return; }
    const action = button.dataset.action;
    if (action) root.querySelectorAll('.rd-action').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    pending.add(button); button.disabled = true; show('');
    try {
      const board = JOB_BOARDS.find(item => item.id === button.dataset.jobBoard);
      if (board) {
        browseMenu.open = false;
        if (onBrowse) await onBrowse(board);
        else await browser.tabs.create({ url: (await readBoardUrls(browser))[board.id], active: true });
      } else if (action === 'Dashboard') onDashboard?.();
      else if (action === 'Settings') await openDashboard('/settings',browser);
      else if (action === 'Profile setup') await openDashboard('/settings/profile', browser);
      else if (action === 'Resume Studio') {
        const window = await browser.windows.getCurrent();
        await openStudioPreview(window.id, browser);
      }
      else if (action === 'Job Queues') { if(onApplications)await onApplications('queue');else await openDashboard('/?tab=queue',browser); }
      else if (action === 'Applications') { if (onApplications) await onApplications('applications'); else await openDashboard('/', browser); }
      else if (action === 'Profile settings') await openDashboard('/settings', browser);
      else if (action === 'Apply to Job') {
        if(onApply){await onApply();return;}
        const window = await browser.windows.getCurrent(), tabs = await browser.tabs.query({ windowId: window.id });
        const eligible = tabs.filter(tab => Number.isSafeInteger(tab.id) && safeJobUrl(tab.url));
        const tab = eligible.find(tab => tab.active) || eligible.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
        if (!tab) throw new Error('Open a job listing before applying.');
        await browser.tabs.update(tab.id, { active: true });
        const capture = await request('CAPTURE_COMMAND', { command: 'capture-job', sourceTabId: tab.id });
        if (!capture?.captureId) throw new Error('The job could not be captured. Review the listing in Resume Studio.');
      }
    } catch (error) { show(error.message || 'The action could not open. Please try again.'); }
    finally {
      pending.delete(button);
      if (alive) button.disabled = jobButtons.has(button) && profileStatus !== 'ready';
    }
  }
  const changed = (changes, area) => {
    if (area !== 'local') return;
    if (changes.profile && changes.profile.newValue == null) markProfileMissing();
    if (WORKSPACE_KEYS.some(key => changes[key])) void refresh();
  };
  const privateChanged = changes => { if (changes['dock-job-records:v1']) void refreshStats(); };
  setProfile('loading');
  root.addEventListener('click', click);
  browser.storage.onChanged.addListener(changed);
  privateStorage.onChanged.addListener(privateChanged);
  const ready = refresh();
  const timer = setInterval(refresh, 60000);
  return { ready, markProfileMissing, close() {
    alive = false;
    clearInterval(timer);
    root.removeEventListener('click', click);
    browser.storage.onChanged.removeListener(changed);
    privateStorage.onChanged.removeListener(privateChanged);
  } };
}

