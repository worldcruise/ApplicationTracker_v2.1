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
  for(const view of [recordsHost,applyHost,meetingsHost,browseHost]){view.className='dock-view-host';view.hidden=true;}
  main.before(recordsHost,applyHost,meetingsHost,browseHost);let records,apply,meetings,browse,viewRequest=0,alive=true;
  const navigation=createDockState({browser,scope:'dock'});
  async function ensureRecords(includeCloud=false){const reply=await withRequestDeadline(browser.runtime.sendMessage({version:1,requestId:crypto.randomUUID(),operation:'DOCK_RECORDS_STATE',payload:{includeCloud}}));if(!reply?.ok)throw Error(reply?.error?.message||'The queue could not load.');return reply.result;}
  function showView(name, state={}){
    void navigation.patch({view:name,...state}).catch(()=>{});
    root.dataset.dockView=name;main.hidden=name!=='dashboard';recordsHost.hidden=!['applications','queue'].includes(name);applyHost.hidden=name!=='apply';meetingsHost.hidden=name!=='meetings';
    browseHost.hidden=name!=='browse';
    if(records){records.root.hidden=recordsHost.hidden;records.root.dataset.dockSection='applications';records.root.querySelector('.jr-manage-menu').hidden=true;records.root.querySelector('[data-command=manage]').setAttribute('aria-expanded','false');}
    if(apply)apply.root.hidden=applyHost.hidden;
    if(meetings){meetings.root.hidden=meetingsHost.hidden;meetings.setVisible(!meetingsHost.hidden);}root.querySelector('#rd-feedback').hidden=true;
  }
  function dashboard(){viewRequest++;showView('dashboard');}
  function showBrowse(board, activate=true){
    viewRequest++;
    browse ||= mountBrowseJobs(browseHost,{browser,onDashboard:dashboard,onApply:()=>showApply()});
    showView('browse',{board:board.id});
    return browse.show(board,activate);
  }
  function showMeetings(focusNeeded=false,{restore=false}={}){
    viewRequest++;meetings ||= mountDockMeetings(meetingsHost,{browser,onDashboard:dashboard,async readMeetings(options){const {meetings,cloudError}=await readWorkspaceSummary(browser,options);return {...meetings,cloudError};}});
    showView('meetings');return meetings.show({focusNeeded,restore});
  }
  async function showApplications(tab='applications',{restore=false}={}){
    const current=++viewRequest,state=await ensureRecords(tab==='queue');if(!alive||current!==viewRequest)return;
    if(tab==='queue'&&!state.cloudError&&!state.jobs.some(record=>record.readOnly))return showApply(undefined,{panel:'results',restore});
    records ||= mountJobRecords(recordsHost,{browser,privateStorage,onResumeInput,cardsOnly:true,onDashboard:dashboard,onApply:showApply});
    records.root.querySelector('.jr-tabs').hidden=true;
    records.root.querySelector('.jr-header h2').textContent=tab==='queue'?'Job Queues':'Applications';
    records.root.querySelector('#jr-main-panel').setAttribute('aria-label',tab==='queue'?'Job Queues':'Applications');
    showView(tab==='queue'?'queue':'applications');await records.show(tab,{restore});
  }
  async function showApply(jobId,options={}){
    const current=++viewRequest;await ensureRecords();if(!alive||current!==viewRequest)return;
    apply ||= mountAIApply(applyHost,{browser,onDashboard:dashboard,access:applyAccess});
    showView('apply');await apply.show(jobId,options);
  }
  const unmount=mountReferenceDashboard(root,browser,{onDashboard:dashboard,onApplications:showApplications,onApply:()=>showApply(),onBrowse:showBrowse,privateStorage});
  const ready = (async () => {
    const request = viewRequest;
    const saved = await navigation.ready;
    if (!alive || request !== viewRequest) return;
    const view = initialView || saved.view;
    if (view === 'apply') await showApply(undefined, { restore: true });
    else if (view === 'applications' || view === 'queue') await showApplications(view, { restore: true });
    else if (view === 'browse') {
      const board = JOB_BOARDS.find(item => item.id === saved.board);
      if (board) await showBrowse(board,false);
    }
    else if (initialView === 'meetings') await showMeetings(false, { restore: true });
    else if (view === 'meetings') dashboard();
  })();
  return {root,ready,showDashboard:dashboard,showApply,showApplications,showMeetings,async editResume(id){await showApply(id,{panel:'results'});},close(){alive=false;viewRequest++;records?.close();apply?.close();meetings?.close();browse?.close();unmount();}};
}
