import {withRequestDeadline} from './request-deadline.js';
import {readDockMeetings} from '../../modules/interviews/dock-meetings-data.js';
import {readMeetingWorkflow,saveMeetingWorkflow} from '../../services/records/meeting-workflow-service.js';

export async function createNativePanelClient(chromeBrowser=chrome){
  const initialWindow=await chromeBrowser.windows.getCurrent();
  async function call(action,envelope){
    const reply=await withRequestDeadline(chromeBrowser.runtime.sendMessage({type:'native-panel:request',action,envelope,windowId:initialWindow.id}));
    if(!reply?.ok)throw Object.assign(Error(reply?.error?.message||'The native side panel could not connect. Reopen it from Chrome’s toolbar.'),{code:reply?.error?.code});return reply.result;
  }
  const context=await call('context'),windowId=context.windowId;
  const browser={...chromeBrowser,
    runtime:{getURL:path=>chromeBrowser.runtime.getURL(path),sendMessage:envelope=>['generation.tab-counts','generation.manage-tabs'].includes(envelope?.type)
      ? chromeBrowser.runtime.sendMessage(envelope) : call('request',envelope)},
    windows:{getCurrent:async()=>({id:windowId})},
    tabs:{query:options=>chromeBrowser.tabs.query({...options,windowId}),create:options=>chromeBrowser.tabs.create({...options,windowId}),
      onActivated:chromeBrowser.tabs.onActivated,onUpdated:chromeBrowser.tabs.onUpdated,
      async update(id,options){const tab=await chromeBrowser.tabs.get(id);if(tab.windowId!==windowId)throw Error('Use this browser window.');return chromeBrowser.tabs.update(id,options);}},
    meetings:{read:()=>readDockMeetings(chromeBrowser)},workflow:{read:()=>readMeetingWorkflow(chromeBrowser),mutate:payload=>saveMeetingWorkflow(payload,chromeBrowser)}
  };
  return {browser,context,takeView:()=>call('take-view')};
}
