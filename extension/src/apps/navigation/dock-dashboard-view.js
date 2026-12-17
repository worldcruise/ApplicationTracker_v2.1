import {DASHBOARD_MARKUP} from '#runtime/studio/reference-dashboard-markup.js';
import {mountReferenceDashboard} from '../../modules/workspace-reporting/reference-dashboard.js';
import {mountJobRecords} from '../../modules/job-queue/job-records-view.js';
import {mountAIApply} from './ai-apply-view.js';
import {studioStorage} from '../../platform/chrome/storage.js';
import {withRequestDeadline} from '../../platform/chrome/request-deadline.js';
import {mountDockMeetings} from '../../modules/interviews/dock-meetings-view.js';
import {createDockState} from '../../platform/chrome/dock-state.js';
import {readWorkspaceSummary} from '../../modules/workspace-reporting/workspace-summary.js';
import {JOB_BOARDS} from '../../modules/job-capture/job-boards.js';
import {mountBrowseJobs} from './browse-jobs-view.js';

export function mountDockDashboard(host,{browser=globalThis.chrome,privateStorage=studioStorage,onResumeInput,applyAccess='',initialView}={}) {
  host.innerHTML=DASHBOARD_MARKUP;
  const doc=host.ownerDocument,root=host.querySelector('#at-reference-dock'),main=root.querySelector('.rd-main');
  const recordsHost=doc.createElement('div'),applyHost=doc.createElement('div'),meetingsHost=doc.createElement('div'),browseHost=doc.createElement('div');
  const workspaces = [recordsHost, applyHost, meetingsHost, browseHost];
  for(const view of workspaces){view.className='dock-view-host';view.hidden=true;}
  main.before(...workspaces);let records,apply,meetings,browse,viewRequest=0,alive=true,profileAvailable=false;
  const navigation=createDockState({browser,scope:'dock'});
  async function ensureRecords(includeCloud=false){const reply=await withRequestDeadline(browser.runtime.sendMessage({version:1,requestId:crypto.randomUUID(),operation:'DOCK_RECORDS_STATE',payload:{includeCloud}}));if(!reply?.ok)throw Error(reply?.error?.message||'The queue could not load.');return reply.result;}
  function showView(name, state={}){
    void navigation.patch({view:name,...state}).catch(()=>{});
    root.dataset.dockView=name;main.hidden=name!=='dashboard';recordsHost.hidden=name!=='applications';applyHost.hidden=name!=='apply';meetingsHost.hidden=name!=='meetings';
    browseHost.hidden=name!=='browse';
    if(records){records.root.hidden=recordsHost.hidden;records.root.dataset.dockSection='applications';records.root.querySelector('.jr-manage-menu').hidden=true;records.root.querySelector('[data-command=manage]').setAttribute('aria-expanded','false');}
    if(apply)apply.root.hidden=applyHost.hidden;
    if(meetings){meetings.root.hidden=meetingsHost.hidden;meetings.setVisible(!meetingsHost.hidden);}root.querySelector('#rd-feedback').hidden=true;
  }
  function dashboard(){viewRequest++;showView('dashboard');}
  function closeWorkspaces() {
    records?.close();
    apply?.close();
    meetings?.close();
    browse?.close();
    records = apply = meetings = browse = undefined;
    for (const workspace of workspaces) workspace.replaceChildren();
  }
  function profileChanged(available) {
    profileAvailable = available;
    if (available) return;
    dashboard();
    closeWorkspaces();
  }
  function showBrowse(board, activate=true){
    if (!profileAvailable) return;
    viewRequest++;
    browse ||= mountBrowseJobs(browseHost,{browser,onDashboard:dashboard,onApply:()=>showApply(),onProfileRequired:dashboardView.markProfileMissing});
    showView('browse',{board:board.id});
    return browse.show(board,activate);
  }
  function showMeetings(focusNeeded=false,{restore=false}={}){
    if (!profileAvailable) {
      const current = ++viewRequest;
      return dashboardView.ready.then(() => {
        if (alive && current === viewRequest && profileAvailable) return showMeetings(focusNeeded, { restore });
      });
    }
    viewRequest++;meetings ||= mountDockMeetings(meetingsHost,{browser,onDashboard:dashboard,async readMeetings(options){const {meetings,cloudError}=await readWorkspaceSummary(browser,options);return {...meetings,cloudError};}});
    showView('meetings');return meetings.show({focusNeeded,restore});
  }
  async function showApplications(tab='applications',{restore=false}={}){
    if (tab === 'queue') return showApply(undefined, {panel:'results',restore});
    const current=++viewRequest;
    await dashboardView.ready;
    if (!alive || current !== viewRequest || !profileAvailable) return;
    const state=await ensureRecords();if(!alive||current!==viewRequest)return;
    if (!state.candidate?.id) { dashboardView.markProfileMissing(); return; }
    records ||= mountJobRecords(recordsHost,{browser,privateStorage,onResumeInput,cardsOnly:true,onDashboard:dashboard,onApply:showApply});
    records.root.querySelector('.jr-tabs').hidden=true;
    records.root.querySelector('.jr-header h2').textContent='Applications';
    records.root.querySelector('#jr-main-panel').setAttribute('aria-label','Applications');
    showView('applications');await records.show(tab,{restore});
  }
  async function showApply(jobId,options={}){
    const current=++viewRequest;
    await dashboardView.ready;
    if (!alive || current !== viewRequest || !profileAvailable) return;
    const state=await ensureRecords();if(!alive||current!==viewRequest)return;
    if (!state.candidate?.id) { dashboardView.markProfileMissing(); return; }
    apply ||= mountAIApply(applyHost,{browser,access:applyAccess});
    showView('apply');await apply.show(jobId,options);
  }
  const dashboardView=mountReferenceDashboard(root,browser,{onDashboard:dashboard,onApplications:showApplications,onApply:()=>showApply(),onBrowse:showBrowse,onProfileChange:profileChanged,privateStorage});
  const ready = (async () => {
    const request = viewRequest;
    const [saved] = await Promise.all([navigation.ready, dashboardView.ready]);
    if (!alive || request !== viewRequest || !profileAvailable) return;
    const view = initialView || (['apply', 'queue'].includes(saved.view) ? 'dashboard' : saved.view);
    if (view === 'apply') await showApply(undefined, { restore: true });
    else if (view === 'applications' || view === 'queue') await showApplications(view, { restore: true });
    else if (view === 'browse') {
      const board = JOB_BOARDS.find(item => item.id === saved.board);
      if (board) await showBrowse(board,false);
    }
    else if (initialView === 'meetings') await showMeetings(false, { restore: true });
    else if (view === 'meetings') dashboard();
  })();
  return {root,ready,showDashboard:dashboard,showApply,showApplications,showMeetings,async editResume(id){await showApply(id,{panel:'results'});},close(){alive=false;viewRequest++;dashboardView.close();closeWorkspaces();}};
}
