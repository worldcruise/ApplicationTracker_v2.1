import { runtimePath } from '../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Window} from 'happy-dom';
import {createApplyJobs} from '#runtime/ai-apply/src/apply-jobs.mjs';
import {autofillPresentation} from '#runtime/ai-apply/src/autofill-workspace.mjs';
import {mountAiTabMonitor} from '#runtime/ai-apply/src/ai-tab-monitor.mjs';
import {DEFAULT_EXPORT_ROOT_KEY,saveDefaultExportRootPath} from '#runtime/studio/default-export-root.js';
import {mountExportFolderConnection} from '#runtime/studio/export-folder-connection.js';
import {mountNativePanelHeader} from '#runtime/studio/native-panel-header.js';
import {event,memoryStorage} from './helpers/dock-records-fixture.mjs';

const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
async function workspace(t){const win=new Window({url:'chrome-extension://test/ai-apply/index.html?windowId=41&nonce=test'});win.document.write(await readFile(runtimePath('ai-apply/index.html'),'utf8'));t.after(()=>win.happyDOM.abort());return win;}
function job(id,url,state='ready'){return{id,updatedAt:'2026-11-10',state,resume:state==='ready'?{}:null,input:{job:{company:'Employer '+id,role:'Engineer',url},profile:{name:'Test User',contact:{email:'test@example.com',phone:'123'}}}};}

test('live AI tab counts stay in the queue while batches run', async t => {
  const { document } = await workspace(t);
  const queue = document.querySelector('#results-panel');
  assert.equal(document.querySelector('#batch-overlay'), null);
  const hosts = [...document.querySelectorAll('[data-ai-tab-monitor]')];
  let value = { opened: 4, generating: 2, idle: 1 }, reads = 0;
  const actions = [];
  const browser = { runtime: { async sendMessage(message) {
    if (message.type === 'generation.manage-tabs') { actions.push([message.provider, message.action]); return { ok: true }; }
    assert.equal(message.type, 'generation.tab-counts');
    reads++;
    return { ok: true, value };
  } } };
  const monitor = mountAiTabMonitor(hosts, { browser });
  t.after(monitor.close);
  assert.equal(reads, 0);
  queue.hidden = false;
  await Promise.all([monitor.refresh(), monitor.refresh()]);
  const counts = host => [...host.querySelectorAll('dd')].map(node => node.textContent);
  assert.deepEqual(counts(queue), ['4', '2', '1']);
  assert.equal(reads, 1);

  value = { opened: 3, generating: 1, idle: 2 };
  await monitor.refresh();
  assert.deepEqual(counts(queue), ['3', '1', '2']);
  assert.equal(reads, 2);
  monitor.setProvider('deepseek');
  await monitor.refresh();
  queue.querySelector('[aria-label="Open a registered DeepSeek tab"]').click();
  await flush();
  assert.deepEqual(actions, [['deepseek', 'add']]);
});

test('granting resume folder access from the queue inspector updates all folder bars', async t => {
  const win = await workspace(t), { document } = win;
  const apply = document.querySelector('#apply-panel'), queue = document.querySelector('#results-panel');
  const applyBar = apply.querySelector('.export-folder-connection');
  const queueBar = queue.querySelector('.export-folder-connection');
  const bars = [...document.querySelectorAll('.export-folder-connection')];
  const changed = event(), settings = { id: 'root', name: 'Resumes', path: 'D:\\Job Search\\Resumes' };
  const storage = { ...memoryStorage({ [DEFAULT_EXPORT_ROOT_KEY]: settings }), onChanged: changed };
  let permission = 'prompt', requests = 0;
  const handle = {
    async queryPermission(options) {
      assert.deepEqual(options, { mode: 'readwrite' });
      return permission;
    },
    async requestPermission(options) {
      assert.deepEqual(options, { mode: 'readwrite' });
      requests++;
      return permission = 'granted';
    },
  };
  const directories = { root: async id => id === settings.id ? { ...settings, handle } : null };
  const connection = mountExportFolderConnection(bars, { storage, directories });
  t.after(connection.close);
  connection.setCandidate('candidate');
  await connection.refresh();
  assert.equal(apply.firstElementChild, applyBar);
  assert.equal(queueBar.nextElementSibling.id, 'queue-ai-tabs');
  const button = queueBar.querySelector('.export-folder-grant');
  for (const bar of bars) {
    assert.equal(bar.dataset.state, 'disconnected');
    const path = bar.querySelector('.export-folder-path');
    const dot = bar.querySelector('.export-folder-indicator');
    assert.equal(path.textContent, settings.path);
    assert.equal(dot, path.previousElementSibling);
    assert.equal(dot.textContent, '');
    assert.equal(dot.getAttribute('aria-label'), 'Not connected');
    assert.equal(bar.querySelector('.export-folder-grant').disabled, false);
  }
  assert.equal(requests, 0);

  apply.hidden = true;
  queue.hidden = false;
  button.click();
  assert.equal(requests, 1, 'The permission request must run directly in the click handler');
  assert.equal(button.disabled, true);
  await flush();
  for (const bar of bars) {
    assert.equal(bar.dataset.state, 'connected');
    assert.equal(bar.querySelector('.export-folder-path').textContent, settings.path);
    assert.equal(bar.querySelector('.export-folder-indicator').getAttribute('aria-label'), 'Connected');
    assert.equal(bar.querySelector('.export-folder-grant').disabled, true);
  }

  permission = 'denied';
  win.dispatchEvent(new win.Event('focus'));
  await flush();
  assert.deepEqual(bars.map(bar => bar.dataset.state), ['disconnected', 'disconnected']);
  assert.equal(button.disabled, false);
});

test('Grant access saves a selected folder in the existing setting and shows the profile override when active', async t => {
  const win = await workspace(t), bar = win.document.querySelector('#apply-folder-connection');
  const changed = event();
  const storage = { ...memoryStorage({}, changed, 'local'), onChanged: changed };
  const roots = new Map();
  const directories = {
    root: async id => roots.get(id),
    remember: async record => roots.set(record.id, record),
    matching: async (_, name) => roots.get(name),
  };
  const connection = mountExportFolderConnection([bar], { storage, directories });
  t.after(connection.close);
  const button = bar.querySelector('.export-folder-grant');
  connection.setCandidate('candidate');
  await connection.refresh();
  assert.equal(bar.dataset.state, 'disconnected');
  assert.equal(button.disabled, false);
  const path = bar.querySelector('.export-folder-path');
  assert.equal(path.textContent, '');

  const handle = { name: 'Applications', queryPermission: async () => 'granted' };
  let cancel = true, picks = 0;
  win.showDirectoryPicker = async options => {
    assert.deepEqual(options, { id: 'default-export-root', mode: 'readwrite' });
    picks++;
    if (cancel) throw new win.DOMException('Picker dismissed', 'AbortError');
    return handle;
  };
  button.click();
  assert.equal(picks, 1, 'The folder picker must run directly in the click handler');
  await flush();
  assert.equal(bar.dataset.state, 'disconnected');
  assert.equal(button.disabled, false);
  assert.equal(bar.querySelector('.export-folder-feedback').hidden, true);
  assert.equal(roots.size, 0);

  cancel = false;
  button.click();
  await flush();
  const saved = (await storage.get(DEFAULT_EXPORT_ROOT_KEY))[DEFAULT_EXPORT_ROOT_KEY];
  assert.equal(saved.name, handle.name);
  assert.equal(roots.get(saved.id).handle, handle);
  assert.equal(bar.dataset.state, 'connected');
  assert.equal(path.textContent, saved.name);

  const fullPath = 'D:\\Job Search\\Applications';
  await saveDefaultExportRootPath(saved.id, fullPath, storage);
  await flush();
  assert.equal(path.textContent, fullPath);

  roots.set(saved.name, { ...roots.get(saved.id), id: `${saved.id}:candidate`, candidateId: 'candidate' });
  await storage.set({ 'autofill-profile:candidate': { studio: { applicationPreferences: { exportDirectory: saved.name } } } });
  await flush();
  assert.equal(path.textContent, fullPath);

  const profileFolder = { id: 'profile-folder', name: saved.name, candidateId: 'candidate', handle: { queryPermission: async () => 'denied' } };
  roots.set(saved.name, profileFolder);
  await connection.refresh();
  assert.equal(path.textContent, profileFolder.name);
  assert.equal(bar.dataset.state, 'disconnected');
  assert.equal(button.disabled, false);
  profileFolder.handle.isSameEntry = async other => other === handle;
  await connection.refresh();
  assert.equal(path.textContent, fullPath);
});

test('webpage matching selects a prepared job, omits unprepared jobs, and respects explicit selection',async t=>{
  const win=await workspace(t),root=win.document,view=createApplyJobs({root}),a=job('a','https://employer.test/a'),b=job('b','https://employer.test/b');
  const draft=job('draft','https://employer.test/draft','queued');
  const state={candidate:{id:'one',name:'Test'},jobs:[a,b,draft],pending:new Set(),currentTabUrl:'https://employer.test/b?utm_source=mail'};
  view.render(state);assert.equal(view.selected().id,'b');assert.equal(root.querySelector('#apply-company').textContent,'Employer b');assert.equal(root.querySelector('.apply-job-picker').hidden,false);assert.equal(root.querySelector('#apply-resume').disabled,false);
  assert.equal(root.querySelector('#apply-job-select option[value=draft]'),null);
  assert.equal(root.querySelector('#apply-update').disabled,false);
  assert.equal(root.querySelector('#apply-copy').dataset.request,'b');assert.equal(root.querySelector('#apply-copy').textContent.trim(),'Copy');
  view.render({...state,pending:new Set(['copy-prompt:b'])});assert.equal(root.querySelector('#apply-copy').disabled,true);
  view.select('a');view.render(state);assert.equal(view.selected().id,'a','A manual choice stays selected on the same webpage');
  view.render({...state,currentTabUrl:'https://employer.test/a'});assert.equal(view.selected().id,'a');
  view.render({...state,currentTabUrl:'https://employer.test/b'});assert.equal(view.selected().id,'b');
  b.input.candidateId=state.candidate.id;
  b.input.job.sourceUrl='https://jobright.ai/jobs/info/b';
  view.render({...state,currentTabUrl:'https://employer.test/a'});assert.equal(view.selected().id,'a');
  view.render({...state,currentTabUrl:'https://jobright.ai/jobs/info/b?displaySource=search&imp_id=other'});
  assert.equal(view.selected().id,'b');
  assert.equal(root.querySelector('.apply-context > :first-child').textContent,'On this page');
});

test('autofill header permits retries and switching from a previous application',()=>{
  const selected=job('one','https://employer.test/a');
  assert.equal(autofillPresentation(selected,null).label,'Autofill');
  assert.equal(autofillPresentation(selected,{jobId:'one',phase:'questions',fields:[]}).disabled,false,'No fields must not permanently disable the action');
  assert.equal(autofillPresentation(selected,{jobId:'one',phase:'paused',fields:[]}).label,'Resume');
  const filled=autofillPresentation(selected,{jobId:'one',phase:'ready',fields:[{filled:true},{filled:false}]});assert.equal(filled.status,'1 of 2 fields filled');assert.equal(filled.label,'Autofill again');
  for(const phase of ['ready','questions','paused','error','filling','drafting','submission-pending'])assert.equal(autofillPresentation(selected,{jobId:'another',phase}).disabled,false,phase+' on another application must not lock this page');
  assert.equal(autofillPresentation(selected,{jobId:'one',tabId:7,phase:'filling'},8).disabled,false,'A second tab can take over the same saved job');
  assert.equal(autofillPresentation(selected,{jobId:'one',tabId:7,phase:'filling'},7).disabled,true,'The current fill still prevents duplicate clicks');
  const queued=autofillPresentation(job('not-ready','https://employer.test/b','queued'),null);assert.equal(queued.disabled,false);assert.equal(queued.status,'Ready to fill saved profile details');
});

test('a ready job exposes its saved documents and disappears if they become stale',async t=>{
  const win=await workspace(t),root=win.document,view=createApplyJobs({root}),saved=job('saved','https://employer.test/job');
  saved.resume={title:'Saved resume'};saved.coverLetterEnabled=true;saved.coverLetter='Saved cover letter';
  const value={candidate:{id:'one',name:'Test'},jobs:[saved],pending:new Set(),currentTabUrl:saved.input.job.url};
  view.render(value);assert.equal(root.querySelector('#apply-download').disabled,false);assert.equal(root.querySelector('#apply-letter-download').disabled,false);assert.equal(root.querySelector('#apply-resume').disabled,false);
  view.render({...value,jobs:[{...saved,coverLetterEnabled:false}]});assert.equal(root.querySelector('#apply-download').disabled,false);assert.equal(root.querySelector('#apply-letter-download').disabled,true);
  view.render({...value,pending:new Set(['download-resume:saved'])});assert.equal(root.querySelector('#apply-download').disabled,true);assert.equal(root.querySelector('#apply-letter-download').disabled,false);
  view.render({...value,jobs:[{...saved,documentsStale:true}]});assert.equal(view.selected(),undefined);assert.equal(root.querySelector('#apply-setup').hidden,true);
});

test('header opens the local profile, preserves its initial, and saves the shared theme',async()=>{
  const win=new Window(),doc=win.document;doc.documentElement.dataset.theme='light';doc.body.innerHTML='<div id="at-reference-dock"><header class="rd-header"><span class="rd-person"><span class="rd-avatar" id="rd-avatar">T</span></span></header></div>';
  const changed=event(),routes=[],browser={storage:{onChanged:changed,local:memoryStorage({},changed,'local')}};
  const header=mountNativePanelHeader(doc.querySelector('#at-reference-dock'),{browser,navigate:async route=>routes.push(route)});await header.ready;
  const account=doc.querySelector('.native-account-button'),theme=doc.querySelector('.native-theme-toggle');assert.equal(account.getAttribute('aria-label'),'Profile settings');account.click();await flush();assert.deepEqual(routes,['/settings']);
  theme.click();await flush();assert.equal((await browser.storage.local.get('ui-theme:v1'))['ui-theme:v1'],'dark');assert.equal(doc.querySelector('#rd-avatar').textContent,'T');
  header.close();win.happyDOM.abort();
});
