import {readWorkspaceSummary,WORKSPACE_KEYS} from './workspace-summary.js';
import {studioStorage} from '../../platform/chrome/storage.js';
import { countApplicationsToday } from './reference-dashboard-data.js';
import { safeJobUrl } from '../job-capture/job-url.js';
import { normalizeDailyGoal } from './web-dashboard-data.js';
import { openDashboard } from '../../apps/navigation/dock.js';
import {appIconUrl} from '../../apps/navigation/branding.js';
import {withRequestDeadline} from '../../platform/chrome/request-deadline.js';
import { JOB_BOARDS, readBoardUrls } from '../job-capture/job-boards.js';

export function mountReferenceDashboard(root, browser = globalThis.chrome, { onDashboard, onApplications, onApply, onBrowse, privateStorage=studioStorage } = {}) {
  const document=root.ownerDocument;
  let alive = true, revision = 0;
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
  const goalRow = root.querySelector('#rd-goal');
  const goalProgress = root.querySelector('#rd-goal-progress');
  const goalCount = root.querySelector('#rd-goal-count');
  const show = message => { if (alive) { feedback.textContent = message; feedback.hidden = !message; } };
  async function request(operation, payload = {}) {
    const reply = await withRequestDeadline(browser.runtime.sendMessage({ version: 1, operation, requestId: crypto.randomUUID(), payload }));
    if (!reply?.ok) throw new Error(reply?.error?.message || 'The dashboard could not load. Please refresh.');
    return reply.result;
  }
  async function refresh(refreshCloud=false) {
    const current = ++revision;
    try {
      const [state, saved, summary] = await Promise.all([
        request('DASHBOARD_STATE'), browser.storage.local.get(['appliedList', 'dailyGoal']),
        readWorkspaceSummary(browser,{refreshCloud}).catch(()=>null),
      ]);
      if (!alive || current !== revision) return;
      const queueTile=root.querySelector('.rd-stat-resume');
      queueTile.querySelector('strong').textContent=summary?String(summary.queue.total):'—';
      queueTile.title=summary?`${summary.queue.total} jobs waiting in your queue`:'Open Job Queues to retry loading';
      const cloudApplications = summary?.applications.filter(record => record.readOnly);
      const applicationsToday = countApplicationsToday(saved.appliedList, cloudApplications);
      const name = state.candidate?.document.candidate.name || 'Create your profile';
      root.querySelector('#rd-name').textContent = name;
      const avatar=root.querySelector('#rd-avatar');if(avatar){avatar.textContent=state.candidate?name.charAt(0).toUpperCase():'–';avatar.title=avatar.tagName==='BUTTON'?'Profile settings · '+name:name;avatar.setAttribute('aria-label',avatar.title);}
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
  async function click(event) {
    if (event.target.closest('#job-records-design,#apply-ready-queue-design,#dock-meetings,#dock-browse-jobs')) return;
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || button.disabled) return;
    if (button.id === 'rd-refresh') { root.querySelectorAll('button[aria-pressed]').forEach(item => item.setAttribute('aria-pressed', 'false')); show(''); await refresh(true); return; }
    const action = button.dataset.action;
    if (action) root.querySelectorAll('.rd-action').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    button.disabled = true; show('');
    try {
      const board = JOB_BOARDS.find(item => item.id === button.dataset.jobBoard);
      if (board) {
        browseMenu.open = false;
        if (onBrowse) await onBrowse(board);
        else await browser.tabs.create({ url: (await readBoardUrls(browser))[board.id], active: true });
      } else if (action === 'Dashboard') onDashboard?.();
      else if (action === 'Settings') await openDashboard('/settings',browser);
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
    finally { if (alive) button.disabled = false; }
  }
  const changed = (changes, area) => { if (area === 'local' && (changes.profile || WORKSPACE_KEYS.some(key=>changes[key]))) refresh(); };
  root.addEventListener('click', click);
  browser.storage.onChanged.addListener(changed);const privateChanged=changes=>{if(changes['dock-job-records:v1'])void refresh();};privateStorage.onChanged.addListener(privateChanged); refresh();
  const timer = setInterval(refresh, 60000);
  return () => { alive = false; revision++; clearInterval(timer); root.removeEventListener('click', click); browser.storage.onChanged.removeListener(changed);privateStorage.onChanged.removeListener(privateChanged); };
}

