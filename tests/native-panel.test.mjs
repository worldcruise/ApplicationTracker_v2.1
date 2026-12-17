import test from 'node:test';
import assert from 'node:assert/strict';
import {configureNativePanel} from '#runtime/studio/native-panel-service.js';
import {createNativePanelClient} from '#runtime/studio/native-panel-client.js';
import {event} from './helpers/dock-records-fixture.mjs';

function fixture(jobrightCheck){
  const opened=[],calls=[],messages=[],dispatched=[],tab={id:7,windowId:41,url:'https://employer.test/job'};
  const browser={runtime:{id:'test',getURL:path=>'chrome-extension://test/'+path,onInstalled:event(),onStartup:event(),onMessage:event(),sendMessage:async message=>messages.push(message),getContexts:async()=>[{contextType:'SIDE_PANEL',documentId:'panel-document',documentUrl:'chrome-extension://test/sidepanel.html',windowId:41}]},action:{onClicked:event()},sidePanel:{setOptions:async options=>calls.push(options),setPanelBehavior:async options=>calls.push(options),open:options=>{opened.push(options);return Promise.resolve();}},tabs:{query:async()=>[tab],create:async options=>calls.push(options),update:async()=>{},get:async()=>tab},scripting:{executeScript:async options=>calls.push(options)}};
  browser.windows={get:async id=>({id,type:'normal'})};
  const service=configureNativePanel({browser,operations:new Set(['DASHBOARD_STATE','DOCK_APPLY_STATE','JOBRIGHT_CHECK_COMPANY']),dispatch:async(...args)=>{dispatched.push(args);if(args[0]==='JOBRIGHT_CHECK_COMPANY')return jobrightCheck?.();return{};}});
  const sender={id:'test',url:'chrome-extension://test/sidepanel.html',frameId:0,documentId:'panel-document'};
  return{browser,service,tab,sender,opened,calls,messages,dispatched};
}
test('Chrome handles the toolbar action and view requests open immediately in the matching window',async()=>{
  const f=fixture();
  assert.deepEqual(f.calls,[{path:'sidepanel.html',enabled:true},{openPanelOnActionClick:true}]);
  const launch=f.service.launch(f.tab);
  assert.deepEqual(f.opened,[{windowId:41}],'The open must happen before awaiting another API');
  await launch;
});
test('panel requests require a real SIDE_PANEL context and cannot access another window or unknown operations',async()=>{
  const f=fixture();assert.deepEqual(await f.service.handle({action:'context'},f.sender),{windowId:41});
  const envelope={version:1,requestId:'request',operation:'DOCK_APPLY_STATE',payload:{}};
  assert.equal((await f.service.handle({action:'request',envelope},f.sender)).ok,true);assert.equal(f.dispatched[0][1].windowId,41);
  await assert.rejects(()=>f.service.handle({action:'request',envelope:{...envelope,payload:{windowId:42}}},f.sender),/this browser window/);
  await assert.rejects(()=>f.service.handle({action:'request',envelope:{...envelope,operation:'PROFILE_SAVE'}},f.sender),/Invalid/);
  for(const patch of [{id:'other'},{url:'https://employer.test/sidepanel.html'},{documentId:'stale-document'}]){
    if(patch.documentId)f.browser.runtime.getContexts=async()=>[];
    await assert.rejects(()=>f.service.handle({action:'context'},{...f.sender,...patch}));
  }
});
test('capture opens Apply to Job in the matching native window and consumes that view once',async()=>{
  const f=fixture();await f.service.launch(f.tab,{view:'apply'});
  assert.deepEqual(await f.service.handle({action:'take-view'},f.sender),{view:'apply'});
  assert.deepEqual(await f.service.handle({action:'take-view'},f.sender),{view:null});
  assert.ok(f.messages.some(message=>message.type==='native-panel:show'&&message.windowId===41));
});

test('the native panel client receives the profile requirement from the Jobright service', async () => {
  const f = fixture(() => { throw Object.assign(Error('Create a candidate profile in Settings.'), { code: 'CANDIDATE_REQUIRED' }); });
  f.browser.windows.getCurrent = async () => ({ id: 41 });
  f.browser.runtime.sendMessage = message => new Promise(resolve => f.browser.runtime.onMessage.emit(message, f.sender, resolve));
  const client = await createNativePanelClient(f.browser);
  await assert.rejects(client.browser.runtime.sendMessage({
    version: 1, operation: 'JOBRIGHT_CHECK_COMPANY', requestId: 'check-company', payload: { jobId: 'listing', company: 'Employer' },
  }), { code: 'CANDIDATE_REQUIRED' });
});

test('browser-hosted senders can still reach services after changing views',async()=>{
  const f=fixture();f.browser.runtime.getContexts=async()=>[{contextType:'SIDE_PANEL',documentUrl:f.sender.url+'#/settings/profile',windowId:-1}];
  const sender={id:'test',url:f.sender.url,origin:'chrome-extension://test'};
  assert.deepEqual(await f.service.handle({action:'context',windowId:41},sender),{windowId:41});
  await assert.rejects(()=>f.service.handle({action:'context',windowId:41},{...sender,tab:{id:7},frameId:1}),/Invalid/);
  f.browser.runtime.getContexts=async()=>[];await assert.rejects(()=>f.service.handle({action:'context',windowId:41},sender),/toolbar/);
});
