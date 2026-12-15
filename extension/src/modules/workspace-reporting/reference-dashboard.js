import {readWorkspaceSummary,WORKSPACE_KEYS} from './workspace-summary.js';
import {studioStorage} from '../../platform/chrome/storage.js';
import { ACTIVITY_MARKUP } from '#runtime/studio/reference-dashboard-markup.js';
import { referenceDashboardData, activityTime, safeJobUrl } from './reference-dashboard-data.js';
import { openDashboard } from '../../apps/navigation/dock.js';
import {appIconUrl} from '../../apps/navigation/branding.js';
import {withRequestDeadline} from '../../platform/chrome/request-deadline.js';

export function mountReferenceDashboard(root, browser = globalThis.chrome, { onApplications, onApply, onMeetings, privateStorage=studioStorage } = {}) {
  const document=root.ownerDocument;
  let alive = true, revision = 0;
  root.querySelector('.rd-queue-summary')?.remove();
  root.querySelectorAll('.rd-action-count').forEach(badge=>badge.remove());
  const logo=document.createElement('img');logo.src=appIconUrl(browser);logo.alt='';logo.width=logo.height=32;root.querySelector('.rd-logo').replaceChildren(logo);
  for(const [selector,action,label]of [['.rd-stat-resume','Job Queues','Open pending job queue'],['.rd-stat-applications','Applications','Open applications']]){
    const previous=root.querySelector(selector);if(previous.tagName!=='BUTTON'){const button=document.createElement('button');button.type='button';button.className=previous.className;button.dataset.action=action;button.setAttribute('aria-label',label);button.append(...previous.childNodes);previous.replaceWith(button);}
  }

  const feedback = root.querySelector('#rd-feedback');
  const previousStat=root.querySelector('.rd-stat-meetings');
  if(previousStat.tagName!=='BUTTON'){const button=document.createElement('button');button.type='button';button.className=previousStat.className;button.dataset.action='Meetings';button.setAttribute('aria-label','Open meetings');button.append(...previousStat.childNodes);previousStat.replaceWith(button);}
  const meetingTile=root.querySelector('.rd-stat-meetings');meetingTile.querySelector('.rd-stat-hint')?.remove();
  const show = message => { if (alive) { feedback.textContent = message; feedback.hidden = !message; } };
  async function request(operation, payload = {}) {
    const reply = await withRequestDeadline(browser.runtime.sendMessage({ version: 1, operation, requestId: crypto.randomUUID(), payload }));
    if (!reply?.ok) throw new Error(reply?.error?.message || 'The dashboard could not load. Please refresh.');
    return reply.result;
  }
  async function refresh(refreshCloud=false) {
    const current = ++revision;
    try {
      const [state, saved, session, summary] = await Promise.all([
        request('DASHBOARD_STATE'), browser.storage.local.get(['appliedList']), browser.storage.session.get(null),
        readWorkspaceSummary(browser,{refreshCloud}).catch(()=>null),
      ]);
      if (!alive || current !== revision) return;
      const queueTile=root.querySelector('.rd-stat-resume');
      queueTile.querySelector('strong').textContent=summary?String(summary.queue.total):'—';
      queueTile.title=summary?`${summary.queue.total} jobs waiting in your queue`:'Open Job Queues to retry loading';
      meetingTile.querySelector('strong').textContent=summary?String(summary.alerts.total):'—';
      meetingTile.dataset.needsAction=String((summary?.alerts.needsAction||0)>0);
      meetingTile.title=summary?`${summary.alerts.today} upcoming today · ${summary.alerts.needsAction} meetings need action`:'Open meetings to retry loading';
      const cloudApplications=summary?.applications.filter(record=>record.readOnly).map(record=>({...record,date:record.createdAt}))||[];
      const data = referenceDashboardData(saved, session, new Date(), state.candidate?.document.candidate.id, cloudApplications);
      const name = state.candidate?.document.candidate.name || 'Create your profile';
      root.querySelector('#rd-name').textContent = name;
      const avatar=root.querySelector('#rd-avatar');if(avatar){avatar.textContent=state.candidate?name.charAt(0).toUpperCase():'–';avatar.title=avatar.tagName==='BUTTON'?'Profile settings · '+name:name;avatar.setAttribute('aria-label',avatar.title);}
      root.querySelector('.rd-stat-applications strong').textContent = String(data.applications);
      const recent=root.querySelector('.rd-recent');recent.replaceChildren();
      for(const record of data.activity){
        const row=document.createElement('button');row.type='button';row.className='rd-activity application cursor-interaction';row.innerHTML=ACTIVITY_MARKUP;row.dataset.url=record.url||'';row.title=`${record.title} · ${record.company}`;
        row.querySelector('.rd-activity-title').textContent=record.title;row.querySelector('.rd-activity-company').textContent=record.company;row.querySelector('.rd-time').textContent=activityTime(record.timestamp);recent.append(row);
      }
      if(!data.activity.length){const empty=document.createElement('p');empty.className='rd-empty';empty.textContent='No recent activity';recent.append(empty);}
      if(summary?.cloudError)show(summary.cloudError);
    } catch (error) { if (alive && current === revision) show(error.message); }
  }
  async function click(event) {
    if (event.target.closest('#job-records-design,#apply-ready-queue-design,#dock-meetings')) return;
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || button.disabled) return;
    if (button.id === 'rd-refresh') { root.querySelectorAll('button[aria-pressed]').forEach(item => item.setAttribute('aria-pressed', 'false')); show(''); await refresh(true); return; }
    const action = button.dataset.action;
    if (action) root.querySelectorAll('.rd-action').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    else if (button.classList.contains('rd-activity')) root.querySelectorAll('.rd-activity').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    button.disabled = true; show('');
    try {
      if (action === 'Web Dashboard') await openDashboard('/dashboard',browser);
      else if (action === 'Settings') await openDashboard('/settings',browser);
      else if (action === 'Browse Jobs') await browser.tabs.create({ url: 'https://www.linkedin.com/jobs/', active: true });
      else if (action === 'Job Queues') { if(onApplications)await onApplications('queue');else await openDashboard('/?tab=queue',browser); }
      else if (action === 'Applications') { if (onApplications) await onApplications('applications'); else await openDashboard('/', browser); }
      else if (action === 'Profile settings') await openDashboard('/settings/profile', browser);
      else if (action === 'Meetings') {if(onMeetings)onMeetings(button===meetingTile&&meetingTile.dataset.needsAction==='true');else await openDashboard('/meetings', browser);}
      else if (action === 'Apply to Job') {
        if(onApply){await onApply();return;}
        const window = await browser.windows.getCurrent(), tabs = await browser.tabs.query({ windowId: window.id });
        const eligible = tabs.filter(tab => Number.isSafeInteger(tab.id) && safeJobUrl(tab.url));
        const tab = eligible.find(tab => tab.active) || eligible.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
        if (!tab) throw new Error('Open a job listing before applying.');
        await browser.tabs.update(tab.id, { active: true });
        const capture = await request('CAPTURE_COMMAND', { command: 'capture-job', sourceTabId: tab.id });
        if (!capture?.captureId) throw new Error('The job could not be captured. Review the listing in Resume Studio.');
      } else if(button.classList.contains('rd-activity')){
        if(onApplications){await onApplications('applications',button.dataset.url);return;}
        const url=safeJobUrl(button.dataset.url);if(url)await browser.tabs.create({url,active:true});else await openDashboard('/',browser);
      }
    } catch (error) { show(error.message || 'The action could not open. Please try again.'); }
    finally { if (alive) button.disabled = false; }
  }
  const changed = (changes, area) => { if (area === 'local' && (changes.profile || WORKSPACE_KEYS.some(key=>changes[key])) || area === 'session' && Object.keys(changes).some(key => key.startsWith('pdf-export:'))) refresh(); };
  root.addEventListener('click', click);
  browser.storage.onChanged.addListener(changed);const privateChanged=changes=>{if(changes['dock-job-records:v1'])void refresh();};privateStorage.onChanged.addListener(privateChanged); refresh();
  const timer = setInterval(refresh, 60000);
  return () => { alive = false; revision++; clearInterval(timer); root.removeEventListener('click', click); browser.storage.onChanged.removeListener(changed);privateStorage.onChanged.removeListener(privateChanged); };
}

