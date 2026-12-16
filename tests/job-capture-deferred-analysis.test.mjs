import { runtimePath } from '../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Window} from 'happy-dom';
import {createStudio} from '#runtime/ai-apply/src/studio.mjs';
import {createJobQueue} from '#runtime/ai-apply/src/job-queue.mjs';
import {setQueueBackend} from '#runtime/ai-apply/src/queue-store.mjs';
import {dockFixture,event} from './helpers/dock-records-fixture.mjs';

for(const sourceUrl of ['https://employer.test/job','https://hiring.cafe/?job=example'])test(`capture queues immediately with old AI setting enabled: ${sourceUrl}`,async t=>{
  const app=await dockFixture(t),win=new Window({url:'chrome-extension://test/ai-apply/index.html'});
  win.document.write(await readFile(runtimePath('ai-apply/index.html'),'utf8'));
  const previous={document:globalThis.document,window:globalThis.window,chrome:globalThis.chrome};
  const hiringCafe=sourceUrl.includes('hiring.cafe'),applicationUrl='https://employer.test/apply';
  const details={salary:'USD 100,000 per year',employmentType:'Full-time',requiredExperience:'3 years',requiredSkills:['Python','SQL']};
  const fields={company:'Employer',role:'Engineer',url:sourceUrl,description:'Build reliable systems.',
    ...details,applicationUrl:hiringCafe?applicationUrl:''};
  const browser={...app.browser,permissions:{request:async()=>true},tabs:{...app.browser.tabs,onUpdated:event(),onRemoved:event(),get:async()=>({id:7,url:sourceUrl})},runtime:{...app.browser.runtime,sendMessage:async message=>message.type==='job.extract'?{ok:true,requestId:message.requestId,fields,cleanupEvidence:{context:'Original listing context'}}:{ok:true}}};
  Object.assign(globalThis,{document:win.document,window:win,chrome:browser});
  t.after(()=>{win.dispatchEvent(new win.Event('pagehide'));Object.assign(globalThis,previous);win.happyDOM.abort();setQueueBackend(undefined);});
  await browser.storage.local.set({analyzeJobsWithAI:true});
  setQueueBackend((action,payload)=>app.request(action==='read'?'AI_APPLY_READ':'AI_APPLY_COMMIT',payload));
  const queue=createJobQueue({channel:null});t.after(()=>queue.dispose());let captures=0,starts=0,resolutions=0;
  const generations={ready:Promise.resolve(),forJob:()=>null,captures:()=>[],subscribe:()=>()=>{},applyUrls:async()=>{resolutions++;return [applicationUrl];},capture:async()=>{captures++;},start:async()=>{starts++;}};
  const dialogs=[];
  const studio=createStudio({queue,generations,openDialog:id=>dialogs.push(id),showStudio:()=>{},showChat:()=>{},moveTab:()=>{},openApplication:()=>{}});
  await studio.ready;studio.updateTabs({count:1,index:1,tabId:7,url:sourceUrl,busy:false});
  win.document.querySelector('#capture-current-job').click();
  for(let i=0;i<100&&!queue.snapshot().requests.length&&!dialogs.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
  const record=queue.snapshot().requests[0];
  assert.ok(record,`Job was not saved. Dialogs: ${dialogs.join(', ')}`);
  assert.equal(record.capturePending,undefined);assert.equal(record.state,'queued');assert.equal(captures,0);assert.equal(starts,0);
  assert.equal(record.input.job.url,hiringCafe?applicationUrl:sourceUrl);
  assert.equal(record.input.job.applicationUrl,applicationUrl);
  assert.equal(record.input.job.sourceUrl,hiringCafe?sourceUrl:undefined);
  assert.equal(resolutions,hiringCafe?0:1);
  for(const [key,value] of Object.entries(details))assert.deepEqual(record.input.job[key],value);
  assert.equal(record.input.job.cleanupEvidence.context,'Original listing context');
  assert.equal(win.document.querySelector('#job-capture-progress').hidden,true);
  studio.updateTabs({count:1,index:1,tabId:7,url:'https://employer.test/another-job',busy:false});
  assert.equal(win.document.querySelector('#job-required-skills').value,'');

  const submitted=await app.request('DOCK_RECORDS_TRACK_SUBMISSION',{
    candidateId:record.input.candidateId,metadata:{jobLink:applicationUrl,jobTitle:fields.role,companyName:fields.company},
  });
  const saved=submitted.applications.find(item=>item.id===submitted.selectedId);
  assert.equal(submitted.queueId,record.id);
  assert.equal(saved.applicationUrl,applicationUrl);
  for(const [key,value] of Object.entries(details))assert.deepEqual(saved[key],value);
});
