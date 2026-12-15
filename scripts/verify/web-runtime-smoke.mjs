import {Window} from 'happy-dom';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {IDBFactory} from 'fake-indexeddb';
import {runtimePath} from '../paths.mjs';

const {emptyProfile,profileToStudio}=await import(pathToFileURL(runtimePath('studio/profile-model.js')).href);
const {DEFAULT_PROMPT}=await import(pathToFileURL(runtimePath('studio/prompt-repository.js')).href);
const manifest=JSON.parse(await readFile(runtimePath('manifest.json'),'utf8'));

const route=process.argv[2]||'/dashboard',action=process.argv[3],page=new Window({url:'chrome-extension://web-runtime/options.html#'+route});
page.document.body.innerHTML='<div id="root"></div>';
const errors=[],originalError=console.error;console.error=(...args)=>errors.push(args.map(value=>value?.stack||String(value)).join(' '));
page.addEventListener('error',event=>{errors.push(event.error?.message||event.message);event.preventDefault();});
process.on('unhandledRejection',error=>errors.push(error.stack||String(error)));
for(const key of ['window','document','navigator','location','history','localStorage','sessionStorage','HTMLElement','HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement','Element','Node','Event','MouseEvent','KeyboardEvent','CustomEvent','MutationObserver','ResizeObserver','DOMException','FormData','getComputedStyle','requestAnimationFrame','cancelAnimationFrame','matchMedia']){
  const value=key==='window'?page:page[key];Object.defineProperty(globalThis,key,{configurable:true,writable:true,value:typeof value==='function'&&['getComputedStyle','requestAnimationFrame','cancelAnimationFrame','matchMedia'].includes(key)?value.bind(page):value});
}
function event(){const listeners=new Set();return{addListener:fn=>listeners.add(fn),removeListener:fn=>listeners.delete(fn),emit:(...args)=>{for(const fn of listeners)fn(...args);}};}
const changes=event(),profile=emptyProfile();profile.nameData.firstName='Runtime';profile.nameData.lastName='Candidate';
const candidate={id:'profile',revision:1,profile,document:profileToStudio(profile,'profile',{})},now=Date.now();
const cloudApplication={id:'supabase:applications:1',type:'applications',company:'Cloud Employer',role:'Cloud Engineer',status:'interview',createdAt:new Date(now-1000).toISOString(),updatedAt:new Date(now).toISOString(),description:'A role stored in Supabase.',url:'https://example.test/cloud',events:[],readOnly:true};
const cloudQueue={...cloudApplication,id:'supabase:queue:1',type:'queue',company:'Cloud Queue',status:'Queued'};
const cloudMeeting={id:'supabase:meeting:1',applicationId:cloudApplication.id,companyName:cloudApplication.company,jobTitle:cloudApplication.role,status:'interview',readOnly:true,meeting:{kind:'interview',round:1,mode:'phone',phone:'+12025550123',startsAt:new Date(now).toISOString(),endsAt:new Date(now+1800000).toISOString(),result:'pending'}};
const saved={profile,dailyGoal:10,'ui-theme:v1':'light',appliedList:[
  {id:'application',jobTitle:'Runtime Engineer',companyName:'Example',jobLink:'https://example.test/job',companyLink:'https://example.test',date:new Date(now-1000).toString(),createdAt:new Date(now-1000).toISOString(),status:'applied',profileName:'Default'},
  {id:'screen',jobTitle:'Platform Engineer',companyName:'Acme',jobLink:'https://acme.test/job',companyLink:'https://acme.test',date:new Date(now-86400000).toString(),status:'screen',profileName:'Default'}
], 'meeting-details:v1':{screen:{kind:'screen',round:1,mode:'phone',phone:'+12025550123',startsAt:new Date(now+1800000).toISOString(),endsAt:new Date(now+3600000).toISOString(),result:'pending'}},'meeting-timezone:v1':'UTC'};
const local={get:async keys=>keys==null?structuredClone(saved):Object.fromEntries((typeof keys==='string'?[keys]:Array.isArray(keys)?keys:Object.keys(keys)).filter(key=>key in saved).map(key=>[key,structuredClone(saved[key])])),set:async patch=>{Object.assign(saved,patch);changes.emit(Object.fromEntries(Object.entries(patch).map(([key,newValue])=>[key,{newValue}])),'local');},remove:async()=>{}};
const actions=[];
const adminUser = { id:'admin', email:'admin@example.test', name:'Admin', role:'admin', status:'approved', reviewedAt:null };
const pendingUser = { id:'pending', email:'pending@example.test', name:'Applicant', role:'user', status:'pending', reviewedAt:null };
const approvedAccount = action === 'supabase-admin'
  ? { status:'connected', role:'admin', email:adminUser.email, userId:adminUser.id }
  : { status:'connected', role:'user', email:'member@example.test', userId:'member' };
let accountConnection = action === 'supabase-landing' ? { status:'signed-out' } : approvedAccount;
let approvedAfterSignIn = false;
const initialAccountStatus = ['supabase-landing','supabase-restore'].includes(action) ? Promise.withResolvers() : null;
let deferFirstAccountStatus = Boolean(initialAccountStatus);
globalThis.indexedDB=new IDBFactory();
globalThis.chrome={runtime:{id:'web-runtime',getURL:value=>'chrome-extension://web-runtime/'+value.replace(/^\//,''),getManifest:()=>manifest,onMessage:event(),onConnect:event(),sendMessage:async message=>{
  const result={requestId:message.requestId,ok:true};
  if (message.operation?.startsWith('SUPABASE_')) {
    result.version = 1;
    if (message.operation === 'SUPABASE_STATUS') {
      if (approvedAfterSignIn) accountConnection = approvedAccount;
      result.result = accountConnection;
      if (deferFirstAccountStatus) {
        deferFirstAccountStatus = false;
        await initialAccountStatus.promise;
      }
    } else if (message.operation === 'SUPABASE_SIGN_IN' && action === 'supabase-landing') {
      actions.push(message);
      accountConnection = { status:'unavailable', reason:'pending', email:approvedAccount.email, message:'Your account is waiting for administrator approval.' };
      result.result = accountConnection;
    } else if (message.operation === 'SUPABASE_SIGN_OUT') {
      approvedAfterSignIn = false;
      accountConnection = { status:'signed-out' };
      result.result = accountConnection;
    } else if (action !== 'supabase-admin') {
      return { ...result, ok:false, error:{code:'ADMIN_REQUIRED',message:'An approved administrator account is required.'} };
    } else if (message.operation === 'SUPABASE_USERS_LIST') {
      result.result = { viewerId:adminUser.id, users:[adminUser, pendingUser] };
    } else if (message.operation === 'SUPABASE_USER_REVIEW') {
      actions.push(message);
      pendingUser.status = 'approved';
      pendingUser.reviewedAt = '2026-12-13T18:00:00.000Z';
      result.result = { id:pendingUser.id, status:pendingUser.status, role:pendingUser.role, reviewedAt:pendingUser.reviewedAt };
    } else if (message.operation === 'SUPABASE_USER_AUDIT') {
      result.result = { entries:[{ id:'1', action:'approve', actor_user_id:adminUser.id, previous_status:'pending', new_status:pendingUser.status, created_at:pendingUser.reviewedAt }], next:null };
    }
    return structuredClone(result);
  }
  if(message.operation==='DOCK_RECORDS_STATE'){
    result.result={candidate:{id:candidate.id,name:'Runtime Candidate'},candidates:[],jobs:[],applications:saved.appliedList.map(row=>({id:row.id,type:'applications',workflowApplicationId:row.id,revision:'1',role:row.jobTitle,company:row.companyName,status:row.status,url:row.jobLink,createdAt:row.createdAt||new Date(row.date).toISOString(),updatedAt:row.createdAt||new Date(row.date).toISOString(),salary:'USD 100000',description:'Build reliable services.',resume:null,events:[]}))};
    if(action==='supabase-cloud'&&message.payload.includeCloud){
      result.result.applications.push(cloudApplication);
      result.result.jobs.push(cloudQueue);
      result.result.cloudMeetingSources=[cloudMeeting];
    }
  }
  else if(message.operation==='PROFILE_STATE')result.result={candidate,profile};
  else if(message.operation==='PROMPT_SETTINGS')result.result={candidate,library:{templates:[DEFAULT_PROMPT],selectedId:DEFAULT_PROMPT.id,revision:1}};
  else if(message.operation==='CANDIDATE_GET')result.result={candidate};
  else if(message.operation==='OPEN_STUDIO_PREVIEW'){actions.push(message);result.result={};}
  else if(message.operation==='DOCK_RECORDS_MUTATE'){actions.push(message);result.result={applications:[],jobs:[]};}
  else{actions.push(message);result.result={candidate};}
  return result;
}},storage:{local,session:local,onChanged:changes},commands:{getAll:async()=>[{name:'read-job-page',shortcut:'Ctrl+Shift+F'}]},windows:{getCurrent:async()=>({id:41,type:'normal'})},tabs:{query:async()=>[],getCurrent:async()=>({id:7,windowId:41}),create:async value=>{actions.push(value);return{id:7,...value};},update:async(id,value)=>({id,...value})}};
function assert(value,message){if(!value)throw Error(message);}
async function until(find, message) {
  const deadline = Date.now() + 3000;
  do {
    const value = find();
    if (value) return value;
    await delay(20);
  } while (Date.now() < deadline);
  throw Error(message + '. ' + document.body.innerText.slice(-400));
}
try{
  let displayedLogin=false;
  const startupObserver=new MutationObserver(()=>{displayedLogin ||= !!document.querySelector('.supabase-landing form');});
  if(initialAccountStatus)startupObserver.observe(document.body,{childList:true,subtree:true});
  await import(pathToFileURL(runtimePath('web-app.js')).href);
  for(let index=0;index<100&&!document.querySelector('.web-app-main,.supabase-landing');index++)await delay(10);
  await delay(200);
  if(initialAccountStatus){
    assert(document.querySelector('.supabase-landing[aria-busy="true"]'), 'The startup screen did not wait for the session result');
    assert(!displayedLogin&&!document.querySelector('.web-app-shell'), 'A page was displayed before the initial session check finished');
    initialAccountStatus.resolve();
  }
  if(action==='supabase-restore'){
    await until(()=>document.querySelector('.meeting-calendar-view'),'The restored session did not open the requested page');
    assert(!displayedLogin, 'The sign-in form flashed before restoring the session');
  }
  startupObserver.disconnect();
  if (action === 'supabase-admin') {
    const usersLink = document.querySelector('a[href="#/settings/users"].settings-section-link');
    assert(usersLink, 'The administrator Settings navigation is missing Users');
    location.hash = usersLink.hash;
    await delay(40);
    const approve = document.querySelector('[aria-label="Approve pending@example.test"]');
    assert(approve, 'The pending account does not have an approval action');
    assert(!document.querySelector('[aria-label="Suspend admin@example.test"]'), 'An administrator can see an action on their own account');
    approve.click();
    await delay(40);
    assert(actions.some(message => message.operation === 'SUPABASE_USER_REVIEW' && message.payload.userId === pendingUser.id && message.payload.action === 'approve'), 'The approval did not reach the worker');
    const reviewed = [...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes(pendingUser.email));
    assert(reviewed?.querySelector('[data-status="approved"]'), 'The updated account status is missing');
    reviewed.querySelector('[aria-label="Audit history for pending@example.test"]').click();
    await delay(40);
    const history = document.querySelector('dialog[open]');
    assert(history?.textContent.includes('Pending → Approved') && history.textContent.includes(adminUser.email), 'The audit history did not display the transition and reviewer');
  }
  if (action === 'supabase-landing') {
    const form = await until(() => document.querySelector('.supabase-landing form'), 'The sign-in form did not render');
    assert(!document.querySelector('.web-app-shell'), 'The requested page rendered before sign-in');
    const email = form.elements.namedItem('email');
    const password = form.elements.namedItem('password');
    const signIn = form.querySelector('[type="submit"]');
    assert(!email.disabled && !password.disabled && !signIn.disabled, 'The account check blocked the login form');
    email.value = approvedAccount.email;
    password.value = 'fixture password';
    signIn.click();
    await until(() => document.querySelector('.supabase-landing')?.textContent.includes('Pending approval'), 'Supabase did not show the pending account status');
    assert(actions.some(message => message.operation === 'SUPABASE_SIGN_IN' && message.payload.email === approvedAccount.email), 'The landing form did not submit to Supabase');
    assert(!document.querySelector('.web-app-shell'), 'A pending account opened the tracker');
    const recheck = await until(() => [...document.querySelectorAll('.supabase-landing button')].find(button => !button.disabled && button.textContent === 'Check connection'), 'The connection check stayed disabled');
    approvedAfterSignIn = true;
    recheck.click();
    await until(() => document.querySelector('.meeting-calendar-view'), 'Sign-in did not restore the requested page');
    location.hash = '#/settings/supabase';
    const signOut = await until(() => [...document.querySelectorAll('.web-app-main button')].find(button => !button.disabled && button.textContent === 'Sign out'), 'The account settings did not open');
    signOut.click();
    await until(() => document.querySelector('.supabase-landing form'), 'Signing out did not return to the landing screen');
    assert(!document.querySelector('.web-app-shell'), 'Signing out left the tracker visible');
  }
  if(action==='supabase-cloud'){
    const sourceLabel='Supabase · Read only';
    const applications=await until(()=>document.querySelector('.applications-table tbody'),'Applications table missing');
    const remote=[...applications.querySelectorAll('tr')].find(row=>row.textContent.includes(cloudApplication.company));
    assert(remote&&!remote.querySelector('.application-delete'), 'Supabase application is missing or has a Delete action');
    assert(!remote.textContent.includes(sourceLabel),'The application shows the Supabase label');
    assert(applications.textContent.includes('Runtime Engineer'),'The local application disappeared');
    location.hash='/?tab=queue';
    const queue=await until(()=>document.querySelector(`[data-id="${cloudQueue.id}"]`),'Supabase queue job missing');
    assert(!queue.querySelector('[data-command="delete"]'),'The Supabase queue job has a Delete action');
    assert(!queue.textContent.includes(sourceLabel),'The queue job shows the Supabase label');
    queue.querySelector('[data-command="details"]').click();
    await until(()=>document.querySelector('#jr-detail-company')?.textContent===cloudQueue.company,'The Supabase job details did not open');
    assert(!document.querySelector('#jr-record-fields').textContent.includes(sourceLabel),'The job details show the Supabase label');
    assert(!document.querySelector('#jr-edit-slot [data-command="edit"]'),'The Supabase queue job can be edited');
    location.hash='/meetings';
    (await until(()=>document.querySelector(`[data-calendar-meeting="${cloudMeeting.id}"]`),'Supabase meeting missing')).click();
    const meeting=await until(()=>document.querySelector('[role="dialog"].meeting-dialog'),'The Supabase meeting details did not open');
    assert(![...meeting.querySelectorAll('button')].some(button=>['Update','Edit meeting'].includes(button.textContent)),'The Supabase meeting can be edited');
    location.hash='/dashboard';
    await until(()=>document.querySelector('.web-dashboard')?.textContent.includes(cloudApplication.company),'The dashboard is missing the Supabase application');
  }
  if(action==='registration-settings'){
    const form=document.querySelector('form'),profileEmail=form.querySelector('[type=checkbox]');
    assert(profileEmail.checked,'New accounts should use the profile email');
    profileEmail.click();await delay(10);
    function enter(type,value){
      const input=form.querySelector(`[type="${type}"]`);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    enter('email','registration@example.test');enter('password','Fixture only!23');
    form.querySelector('[type=submit]').click();await delay(20);
    const account=saved.autofillAccount;
    assert(account?.accountEmail==='registration@example.test'&&account.accountPassword==='Fixture only!23'&&account.useProfileEmail===false,'Saving the registration account failed');
    location.hash='/settings/other';await delay(20);location.hash='/settings/ai/autofill';await delay(20);
    assert(document.querySelector('input[type="password"]').value===account.accountPassword,'Saved registration settings did not reload');
  }
  if(action==='sidebar-toggle'){
    const toggle=document.querySelector('.workspace-sidebar-toggle');assert(toggle,'Sidebar toggle missing');toggle.click();await delay(20);
    assert(document.documentElement.dataset.webSidebarCollapsed==='true','Sidebar did not collapse');location.hash='/settings/other';await delay(30);assert(document.documentElement.dataset.webSidebarCollapsed==='true','Navigation lost the sidebar preference');
  }
  if(action==='filters'){
    const search=document.querySelector('[data-test=applications-table-filter-input]');assert(search,'Application search missing');
    const setter=Object.getOwnPropertyDescriptor(page.HTMLInputElement.prototype,'value').set;setter.call(search,'Acme');search.dispatchEvent(new page.Event('input',{bubbles:true}));await delay(30);
    assert(!document.querySelector('tbody')?.textContent.includes('Runtime Engineer'),'Application search did not filter rows');
  }
  if(action==='application-board'){
    document.querySelector('[data-record-view=board]').click();
    for(let attempt=0;attempt<100&&!document.querySelector('[data-test=applications-board-column-applied] .application-status-tag');attempt++)await delay(10);
    assert(document.querySelector('[data-test=applications-board]'),'Application board missing');assert(document.querySelector('[data-test=applications-board-column-applied] .application-status-tag')?.textContent==='Applied','An application was rendered as a pending meeting');
  }
  if(action==='application-transfer'){
    const button=label=>[...document.querySelectorAll('.application-manage-menu button')].find(node=>node.textContent===label);
    assert(button('Import')&&button('Export'),'Applications Manage is missing import or export');
    let exported,filename;URL.createObjectURL=blob=>{exported=blob;return'blob:test-export';};URL.revokeObjectURL=()=>{};page.HTMLAnchorElement.prototype.click=function(){filename=this.download;};
    button('Export').click();await delay(30);
    const full=document.querySelector('[aria-label="Export the application data"]');assert(full&&!full.checked,'Full application export must be opt-in');
    full.click();document.querySelector('[aria-label="Select all shown records"]').click();document.querySelector('.record-export-confirm').click();await delay(30);
    assert(filename?.endsWith('.json'),'Full application export did not download JSON');const data=JSON.parse(await exported.text());assert(data.applications[0].status==='applied'&&data.applications[0].created_at,'Full export lost status or created_at');
    button('Import').click();await delay(20);const file=document.querySelector('.queue-import-dialog input[type=file]');assert(file?.accept.includes('.json'),'Applications importer does not accept JSON');document.querySelector('.queue-import-dialog .record-delete-close').click();
    document.querySelector('[data-record-view=cards]').click();await delay(80);assert(button('Import')&&button('Export'),'Card view has no import/export');
    document.querySelector('[data-record-view=board]').click();await delay(100);assert(button('Import')&&button('Export'),'Board view has no import/export');
  }
  if(action==='calendar-ranges'){
    assert(document.querySelector('.meeting-calendar-view'),'Calendar missing');
    const controls=[...document.querySelectorAll('button')];for(const label of ['Day','Week','Month'])assert(controls.some(button=>button.textContent.trim()===label),label+' calendar control missing');
  }
  if(action==='header-actions'){
    document.querySelector('.web-theme-toggle').click();await delay(30);assert(saved['ui-theme:v1']==='dark','Theme did not save');
    assert(!document.querySelector('.web-sign-in,.web-db-button'),'Retired account controls are still present');
  }
  if(action==='studio')assert(actions.some(value=>value.operation==='OPEN_STUDIO_PREVIEW'),'Resume Studio navigation did not open its preview');
  const report={route,errors,headings:[...document.querySelectorAll('h1,h2')].map(node=>node.textContent),text:document.querySelector('.web-app-main')?.textContent,applicationBoard:!!document.querySelector('[data-test=applications-board]')};
  originalError(JSON.stringify(report));if(errors.length)process.exitCode=1;
}catch(error){originalError(error);process.exitCode=1;}finally{initialAccountStatus?.resolve();console.error=originalError;await Promise.race([page.happyDOM.abort(),delay(500)]);process.exit(process.exitCode||0);}
