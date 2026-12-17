import { runtimePath } from '../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Window} from 'happy-dom';
import {createStudio} from '#runtime/ai-apply/src/studio.mjs';
import {createJobQueue} from '#runtime/ai-apply/src/job-queue.mjs';
import {setQueueBackend} from '#runtime/ai-apply/src/queue-store.mjs';
import {dockFixture,event} from './helpers/dock-records-fixture.mjs';

for(const [sourceUrl, method] of [
  ['https://employer.test/job','capture'],
  ['https://hiring.cafe/?job=example','capture'],
  ['https://jobright.ai/jobs/info/first?displaySource=recommend','capture'],
  ['https://jobright.ai/jobs/info/second?from=share','manual'],
])test(`${method} queues immediately with old AI setting enabled: ${sourceUrl}`,async t=>{
  const app=await dockFixture(t),win=new Window({url:'chrome-extension://test/ai-apply/index.html'});
  win.document.write(await readFile(runtimePath('ai-apply/index.html'),'utf8'));
  const previous={document:globalThis.document,window:globalThis.window,chrome:globalThis.chrome};
  const hiringCafe=sourceUrl.includes('hiring.cafe'),applicationUrl='https://employer.test/apply';
  const jobright=sourceUrl.startsWith('https://jobright.ai/');
  const expectedSource=jobright?sourceUrl.split('?')[0]:hiringCafe?sourceUrl:undefined;
  const details={salary:'USD 100,000 per year'};
  const fields={company:'Employer',role:'Engineer',url:jobright?applicationUrl:sourceUrl,description:'Build reliable systems.',
    ...details,applicationUrl:hiringCafe||jobright?applicationUrl:''};
  const browser={...app.browser,permissions:{request:async()=>true},tabs:{...app.browser.tabs,onUpdated:event(),onRemoved:event(),get:async()=>({id:7,url:sourceUrl})},runtime:{...app.browser.runtime,sendMessage:async message=>message.type==='job.extract'?{ok:true,requestId:message.requestId,fields,...(jobright?{pageUrl:sourceUrl}:{}),cleanupEvidence:{context:'Original listing context'}}:{ok:true}}};
  Object.assign(globalThis,{document:win.document,window:win,chrome:browser});
  t.after(()=>{win.dispatchEvent(new win.Event('pagehide'));Object.assign(globalThis,previous);win.happyDOM.abort();setQueueBackend(undefined);});
  await browser.storage.local.set({analyzeJobsWithAI:true});
  setQueueBackend((action,payload)=>app.request(action==='read'?'AI_APPLY_READ':'AI_APPLY_COMMIT',payload));
  const queue=createJobQueue({channel:null});t.after(()=>queue.dispose());let captures=0,starts=0,resolutions=0;
  const generations={ready:Promise.resolve(),forJob:()=>null,captures:()=>[],subscribe:()=>()=>{},applyUrls:async()=>{resolutions++;return [applicationUrl];},capture:async()=>{captures++;},start:async()=>{starts++;}};
  const dialogs=[];
  const studio=createStudio({queue,generations,openDialog:id=>dialogs.push(id),showStudio:()=>{},showChat:()=>{},moveTab:()=>{},openApplication:()=>{}});
  await studio.ready;studio.updateTabs({count:1,index:1,tabId:7,url:sourceUrl,busy:false});
  if(method==='manual') {
    for(const [selector, value] of [
      ['#job-company',fields.company], ['#job-title',fields.role], ['#job-description',fields.description],
      ['#job-application-url',applicationUrl], ['#job-salary',details.salary],
    ]) win.document.querySelector(selector).value=value;
    win.document.querySelector('#add-request').click();
  } else win.document.querySelector('#capture-current-job').click();
  for(let i=0;i<100&&!queue.snapshot().requests.length&&!dialogs.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
  const record=queue.snapshot().requests[0];
  assert.ok(record,`Job was not saved. Dialogs: ${dialogs.join(', ')}`);
  assert.equal(record.capturePending,undefined);assert.equal(record.state,'queued');assert.equal(captures,0);assert.equal(starts,0);
  assert.equal(record.input.job.url,hiringCafe||jobright?applicationUrl:sourceUrl);
  assert.equal(record.input.job.applicationUrl,applicationUrl);
  assert.equal(record.input.job.sourceUrl,expectedSource);
  assert.equal(resolutions,hiringCafe||jobright?0:1);
  for(const [key,value] of Object.entries(details))assert.deepEqual(record.input.job[key],value);
  if(method==='capture')assert.equal(record.input.job.cleanupEvidence.context,'Original listing context');
  assert.equal(win.document.querySelector('#job-capture-progress').hidden,true);
  const captureButton = win.document.querySelector('#capture-current-job');
  if(jobright) {
    studio.updateTabs({count:1,index:1,tabId:7,url:`${expectedSource}?displaySource=liked&imp_id=other`,busy:true});
    assert.equal(win.document.querySelector('#capture-current-job-label').textContent,'Already in Job Queues');
    assert.equal(captureButton.hidden,false);
    assert.equal(captureButton.disabled,true);
    assert.equal(captureButton.getAttribute('aria-busy'),'false');
    const jobId=new URL(expectedSource).pathname.split('/').at(-1);
    assert.deepEqual(await app.request('JOBRIGHT_CHECK_COMPANY',{jobId,company:'Renamed Employer'}),{status:'duplicate'});
  }
  if (sourceUrl === 'https://employer.test/job') {
    const targetUrl = 'https://employer.test/application/step-1';
    const run = { tabId: 7, phase: 'questions', listingUrl: sourceUrl, targetUrl, visitedUrls: [sourceUrl, targetUrl] };
    studio.updateApplicationSession(run);
    studio.updateTabs({count:1,index:1,tabId:7,url:'https://employer.test/application/step-2',busy:false});
    assert.equal(captureButton.hidden, true);
    assert.equal(captureButton.disabled, true);
    studio.updateApplicationSession(null, [{ ...run, phase: 'submitted' }]);
    studio.updateTabs({count:1,index:1,tabId:7,url:'https://employer.test/thank-you',busy:false});
    assert.equal(captureButton.hidden, true);
    assert.equal(captureButton.disabled, true);
  }
  const nextTab = {count:1,index:1,tabId:7,url:'https://employer.test/another-job'};
  studio.updateTabs({...nextTab,busy:true});
  assert.equal(captureButton.disabled,true);
  assert.equal(captureButton.getAttribute('aria-busy'),'true');
  studio.updateTabs({...nextTab,busy:false});
  assert.equal(captureButton.disabled,false);
  assert.equal(captureButton.getAttribute('aria-busy'),'false');

  const submitted=await app.request('DOCK_RECORDS_TRACK_SUBMISSION',{
    candidateId:record.input.candidateId,metadata:{jobLink:applicationUrl,jobTitle:fields.role,companyName:fields.company},
  });
  const saved=submitted.applications.find(item=>item.id===submitted.selectedId);
  assert.equal(submitted.queueId,record.id);
  assert.equal(saved.applicationUrl,applicationUrl);
  assert.equal(saved.sourceUrl,expectedSource);
  for(const [key,value] of Object.entries(details))assert.deepEqual(saved[key],value);
});
