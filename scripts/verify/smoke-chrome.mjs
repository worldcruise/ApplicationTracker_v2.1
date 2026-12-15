import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { features } from '../build/module-sources.mjs';
import { distRoot, integratedPackage } from '../paths.mjs';

function connection(browser) {
  const pending = new Map();
  let buffer = '', sequence = 0;
  browser.stdio[4].setEncoding('utf8');
  browser.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line), request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Chrome timed out during ' + method));
    }, 25000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

// Serialized into the real options page. Supabase replies, the candidate, and the
// input CSV are fixtures; the record worker, storage, and download are real.
async function exerciseRecords() {
  async function until(find, label) {
    const deadline = Date.now() + 8000;
    do {
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 40));
    } while (Date.now() < deadline);
    throw new Error(label + ' unavailable. ' + document.body.innerText.slice(-400));
  }
  const form = await until(() => document.querySelector('.supabase-landing form'), 'Supabase landing form');
  if (document.querySelector('.web-app-shell')) throw new Error('The tracker opened before sign-in');
  const password = form.elements.namedItem('password');
  document.querySelector('button[aria-controls="supabase-password"]').click();
  await until(() => password.type === 'text', 'Supabase show password');
  document.querySelector('button[aria-controls="supabase-password"]').click();
  await until(() => password.type === 'password', 'Supabase hide password');

  const sendToWorker = chrome.runtime.sendMessage.bind(chrome.runtime);
  let authenticated = false;
  chrome.runtime.sendMessage = (message, ...options) => {
    if (message?.operation === 'SUPABASE_SIGN_IN') {
      if (message.payload.email !== 'build@example.test' || message.payload.password !== 'fixture password') {
        throw new Error('Unexpected sign-in fixture credentials');
      }
      authenticated = true;
    } else if (message?.operation === 'SUPABASE_SIGN_OUT') {
      authenticated = false;
    } else if (message?.operation !== 'SUPABASE_STATUS') {
      return sendToWorker(message, ...options);
    }
    const result = authenticated ? { status: 'connected', email: 'build@example.test', role: 'user' } : { status: 'signed-out' };
    return Promise.resolve({ version: 1, requestId: message.requestId, ok: true, result });
  };
  form.elements.namedItem('email').value = 'build@example.test';
  password.value = 'fixture password';
  form.querySelector('button[type="submit"]').click();
  await until(() => document.querySelector('.web-dashboard'), 'Dashboard after sign-in');
  location.hash = '/';
  const { emptyProfile } = await import(chrome.runtime.getURL('studio/profile-model.js'));
  const profile = emptyProfile();
  Object.assign(profile.nameData, { firstName: 'Build', lastName: 'Review' });
  await chrome.storage.local.set({profile});
  const manage = name => [...document.querySelectorAll('.application-manage-menu button')].find(b => b.textContent === name);
  const open = async name => {
    const button = await until(() => manage(name), name);
    button.closest('details').open = true;
    button.click();
  };
  await open('Import');
  const input = await until(() => document.querySelector('.queue-import-dialog input[type=file]'), 'CSV chooser');
  const transfer = new DataTransfer();
  transfer.items.add(new File(['Company,Role,Application link,Salary,JD\nBuild Review,Designer,https://example.test/work/47,,Browser fixture'], 'sample.csv', {type:'text/csv'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles:true}));
  (await until(() => document.querySelector('.queue-import-dialog button.record-export-confirm:enabled'), 'Import action')).click();
  await until(() => document.querySelector('.queue-import-report')?.textContent.includes('Imported 1 applications'), 'Imported row');
  document.querySelector('.queue-import-dialog .record-delete-close').click();
  const saved = (await chrome.storage.local.get('appliedList')).appliedList;
  if (saved?.length !== 1 || saved[0].companyName !== 'Build Review') throw new Error('Imported record did not persist');
  await open('Export');
  (await until(() => document.querySelector('[aria-label="Export the application data"]'), 'Full JSON option')).click();
  document.querySelector('[aria-label="Select all shown records"]').click();
  (await until(() => document.querySelector('button.record-export-confirm:enabled'), 'Export action')).click();
  location.hash = '/dashboard';
  await until(() => document.querySelector('.web-dashboard')?.innerText.includes('Build Review'), 'Dashboard activity');
  location.hash = '/meetings';
  await until(() => document.querySelector('.meeting-calendar-view'), 'Meetings calendar');
  location.hash = '/settings/profile';
  (await until(() => document.querySelector('a[href="#/settings/supabase"]'), 'Supabase settings link')).click();
  (await until(() => [...document.querySelectorAll('.web-app-main button')].find(button => button.textContent === 'Sign out'), 'Supabase sign-out')).click();
  await until(() => document.querySelector('.supabase-landing form'), 'Sign-in after signing out');
  if (document.querySelector('.web-app-shell')) throw new Error('Signing out exposed the requested tracker page');
  return true;
}

async function checkPackage(send, name, scratch) {
  const install = await send('Extensions.loadUnpacked', { path: path.join(distRoot, name) });
  const directory = path.join(scratch, name);
  await mkdir(directory);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  const {targetId} = await send('Target.createTarget', {url:'about:blank'});
  try {
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten:true});
    for (const page of ['sidepanel.html','options.html']) {
      await send('Page.navigate', {url:'chrome-extension://' + install.id + '/' + page}, sessionId);
      for (let attempt = 0; attempt < 100; attempt++) {
        const ready = await send('Runtime.evaluate', {expression:`location.pathname === '/${page}' && !!document.querySelector('.supabase-landing form button[type="submit"]:enabled')`,returnByValue:true},sessionId);
        if (ready.result.value) break;
        if (attempt === 99) throw new Error('Sign-in failed to mount for ' + name + '/' + page);
        await delay(60);
      }
    }
    const result = await send('Runtime.evaluate', {expression:'(' + exerciseRecords.toString() + ')()',awaitPromise:true,returnByValue:true,userGesture:true},sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    if (result.result.value !== true) throw new Error('UI check did not complete');
    for (let attempt = 0; attempt < 100; attempt++) {
      const file = (await readdir(directory)).find(file => file.endsWith('.json'));
      if (file) {
        const data = JSON.parse(await readFile(path.join(directory, file), 'utf8'));
        const [record] = data.applications;
        if (record?.company !== 'Build Review' || record?.role !== 'Designer' || record?.status !== 'applied') throw new Error('Downloaded JSON does not match the imported record');
        console.log(name + ' passed Chrome sign-in for both entry points, CSV import, JSON download, dashboard, calendar and sign-out.');
        return;
      }
      await delay(50);
    }
    throw new Error('Missing JSON download for ' + name);
  } finally {
    await send('Target.closeTarget', {targetId});
    await send('Extensions.uninstall', {id:install.id});
  }
}

const available = [...Object.keys(features), integratedPackage];
const packages = process.argv[2] === '--each' ? available : [process.argv[2] || integratedPackage];
for (const name of packages) if (!available.includes(name)) throw new Error('Unknown package ' + name);
const scratch = await mkdtemp(path.join(tmpdir(), 'tracker-module-check-'));
const chromePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const browser = spawn(chromePath, ['--headless=new','--disable-gpu','--disable-sync','--disable-background-networking','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND','--remote-debugging-pipe','--enable-unsafe-extension-debugging','--user-data-dir=' + path.join(scratch,'profile')], {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
const closed = new Promise(resolve => browser.once('close',resolve));
try {
  await new Promise((resolve,reject) => { browser.once('spawn',resolve); browser.once('error',reject); });
  const send = connection(browser);
  try {
    for (const name of packages) await checkPackage(send, name, scratch);
  } finally {
    await send('Browser.close').catch(() => browser.kill());
    await closed;
  }
} finally {
  await rm(scratch,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
