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

// Serialized into the browser-hosted side panel. Supabase replies, the candidate, and the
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
  const manifest = chrome.runtime.getManifest();
  if (manifest.options_ui || manifest.options_page || manifest.side_panel.default_path !== 'sidepanel.html') {
    throw new Error('Unexpected tracker entry points in the manifest');
  }
  if (!(await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).some(context => context.documentUrl === location.href)) {
    throw new Error('Chrome did not open the native side panel');
  }
  if (document.querySelector('#at-reference-dock')) throw new Error('The tracker opened before sign-in');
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
  await until(() => document.documentElement.dataset.panelReady === 'true', 'Dashboard after sign-in');
  if (document.querySelector('.rd-stat-meetings, [data-action="Meetings"], [data-action="Resume Studio"]')) {
    throw new Error('The sidebar still contains Meetings or Resume Studio shortcuts');
  }
  const { emptyProfile } = await import(chrome.runtime.getURL('studio/profile-model.js'));
  const profile = emptyProfile();
  Object.assign(profile.nameData, { firstName: 'Build', lastName: 'Review' });
  await chrome.storage.local.set({profile, dailyGoal:8});
  document.querySelector('[data-action="Applications"]').click();
  await until(() => document.querySelector('#at-reference-dock').dataset.dockView === 'applications', 'Applications');
  const open = async name => {
    document.querySelector('#job-records-design [data-command="manage"]').click();
    (await until(() => document.querySelector(`#job-records-design [data-command="${name}"]:enabled`), name)).click();
  };
  await open('import-records');
  const input = await until(() => document.querySelector('.queue-import-dialog input[type=file]'), 'CSV chooser');
  const transfer = new DataTransfer();
  transfer.items.add(new File([
    'Company,Role,Application link,Salary,JD\n',
    'Build Review,Designer,https://example.test/work/47,,Browser fixture\n',
    'Layout Check,Engineer,https://example.test/work/48,,Browser fixture',
  ], 'sample.csv', {type:'text/csv'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles:true}));
  (await until(() => document.querySelector('.queue-import-dialog button.record-export-confirm:enabled'), 'Import action')).click();
  await until(() => document.querySelector('.queue-import-report')?.textContent.includes('Imported 2 applications'), 'Imported rows');
  document.querySelector('.queue-import-dialog .record-delete-close').click();
  const saved = (await chrome.storage.local.get('appliedList')).appliedList;
  const imported = saved?.find(record => record.companyName === 'Build Review');
  if (saved?.length !== 2 || !imported) throw new Error('Imported records did not persist');
  const cards = await until(() => {
    const elements = [...document.querySelectorAll('.jr-application-record')];
    return elements.length === 2 && elements;
  }, 'Imported application cards');
  const card = cards.find(element => element.querySelector('h3').textContent === 'Build Review');
  const appliedAt = new Date(imported.createdAt).toISOString();
  const date = card.querySelector('time');
  if (card.querySelector('.jr-status') || date?.dateTime !== appliedAt || !date.textContent.startsWith('Applied at ')) {
    throw new Error('The application card does not show its creation time');
  }
  const [first, second] = cards.map(element => element.getBoundingClientRect());
  const actions = card.querySelector('.jr-record-actions').getBoundingClientRect();
  const stamp = date.getBoundingClientRect();
  if (Math.abs(first.left - second.left) > 1 || Math.abs(first.width - second.width) > 1 ||
      second.top < first.bottom || date !== card.lastElementChild || stamp.top < actions.bottom ||
      Math.abs(stamp.right - actions.right) > 1 || getComputedStyle(date).textAlign !== 'right') {
    throw new Error('Application cards did not stack with Applied at at the bottom right');
  }
  card.querySelector('.jr-card-main').click();
  const detailDate = await until(() => {
    const node = document.querySelector('#jr-detail-updated');
    return node?.dateTime === appliedAt && node.textContent.startsWith('Applied at ') && node;
  }, 'Applied at in application details');
  if (detailDate.closest('#jr-detail').querySelector('#jr-record-fields').textContent.includes('Status')) {
    throw new Error('Application details still show status');
  }
  document.querySelector('#job-records-design [data-command="back"]').click();
  await open('export-records');
  (await until(() => document.querySelector('[aria-label="Export the application data"]'), 'Full JSON option')).click();
  document.querySelector('[aria-label="Select all shown records"]').click();
  (await until(() => document.querySelector('button.record-export-confirm:enabled'), 'Export action')).click();
  document.querySelector('#job-records-design [data-command="dashboard"]').click();
  await until(() => document.querySelector('#at-reference-dock')?.dataset.dockView === 'dashboard', 'Dashboard view');
  const goal = document.querySelector('#rd-goal-progress');
  const count = document.querySelector('#rd-goal-count');
  await until(() => goal.value === 2 && goal.max === 8 && count.textContent === '2/8', 'Daily goal progress');
  if (goal.parentElement.innerText.trim() !== '2/8' || getComputedStyle(goal.parentElement).backgroundColor !== 'rgba(0, 0, 0, 0)') {
    throw new Error('The goal row should show only the progress bar and count');
  }
  await chrome.storage.local.set({dailyGoal:1});
  await until(() => goal.value === 1 && goal.max === 1 && count.textContent === '2/1', 'Updated daily goal progress');
  const {id:windowId} = await chrome.windows.getCurrent();
  const studio = await chrome.runtime.sendMessage({
    type:'native-panel:request', action:'request', windowId,
    envelope:{version:1, requestId:crypto.randomUUID(), operation:'OPEN_STUDIO_PREVIEW', payload:{windowId}},
  });
  if (!studio?.ok || !studio.result?.ok) throw new Error(studio?.error?.message || 'Resume Studio could not open');
  (await until(() => document.querySelector('.native-account-button'), 'Profile settings')).click();
  const settingsRoot = '.native-panel-settings';
  async function atSettingsPage(route, title) {
    await until(() => location.hash === '#' + route && [...document.querySelectorAll(settingsRoot + ' :is(h1,h2)')]
      .some(node => node.textContent === title), title);
  }
  async function openSettingsPage(route, title) {
    (await until(() => document.querySelector(`${settingsRoot} a[href="#${route}"]`), title + ' link')).click();
    await atSettingsPage(route, title);
  }
  await atSettingsPage('/settings', 'Settings');
  if (document.querySelector(`${settingsRoot} .af-profile, ${settingsRoot} [href="#/settings/users"]`)) {
    throw new Error('The settings menu displayed a form or an administrator-only link');
  }
  await openSettingsPage('/settings/profile', 'Profile');
  async function openProfilePage(section, title) {
    const button = await until(() => document.querySelector(`.af-nav:not([hidden]) [data-section="${section}"]`), title + ' link');
    button.click();
    await atSettingsPage('/settings/profile/' + section, title);
    if (!document.querySelector('.af-nav').hidden || document.querySelector('.af-content').hidden) {
      throw new Error('The profile menu and editor should occupy separate pages');
    }
  }
  for (const [section, title, field] of [
    ['resume', 'Resume', '[aria-label="Upload or replace resume"]'],
    ['education', 'Education', '.af-content .af-link'],
    ['experience', 'Work experience', '.af-content .af-link'],
    ['skills', 'Skills & languages', '[aria-label^="Skills (one per line"]'],
    ['employment', 'Equal employment', '[name="sponsorship"]'],
  ]) {
    await openProfilePage(section, title);
    const editorField = await until(() => document.querySelector(field), title + ' editor');
    if (section === 'resume') {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['%PDF-1.7 smoke fixture'], 'sample-resume.pdf', { type: 'application/pdf' }));
      editorField.files = transfer.files;
      editorField.dispatchEvent(new Event('change', { bubbles: true }));
      const recovery = await until(() => document.querySelector('.af-resume-recovery'), 'Resume parser recovery');
      if (!document.querySelector('.af-message').textContent.includes('HTTP 504')) throw new Error('The profile lost the parser timeout error');
      [...recovery.querySelectorAll('button')].find(button => button.textContent === 'Attach file only').click();
      const review = await until(() => {
        const banner = document.querySelector('.af-review-banner:not([hidden])');
        return banner?.textContent.includes('Resume ready to attach') && banner;
      }, 'Resume attachment review');
      const reviewPages = [
        ['personal', 'Personal information'], ['education', 'Education'],
        ['experience', 'Work experience'], ['skills', 'Skills & languages'],
      ];
      for (const [index, [reviewSection, reviewTitle]] of reviewPages.entries()) {
        await atSettingsPage('/settings/profile/' + reviewSection, reviewTitle);
        await until(() => review.textContent.includes(`Step ${index + 1} of ${reviewPages.length}`), reviewTitle + ' progress');
        const control = await until(() => document.querySelector('.af-footer .af-primary:enabled'), reviewTitle + ' action');
        if (index < reviewPages.length - 1) {
          if (control.textContent !== 'Next') throw new Error('The resume review did not offer the next profile page');
          control.click();
        } else if (control.textContent !== 'Save profile') {
          throw new Error('The last resume review page did not offer to save the profile');
        }
      }
      review.querySelector('button').click();
    }
    await openSettingsPage('/settings/profile', 'Profile');
  }
  await openProfilePage('personal', 'Personal information');
  const firstName = await until(() => document.querySelector('.af-content [name="firstName"]'), 'First name');
  firstName.value = 'Updated fixture';
  firstName.dispatchEvent(new Event('input', {bubbles:true}));
  history.back();
  await atSettingsPage('/settings/profile', 'Profile');
  if (!document.querySelector('.af-content').hidden) throw new Error('The profile editor is visible on the profile menu');
  await openProfilePage('preferences', 'Preferences');
  const preferredRole = await until(() => document.querySelector('.af-content [name="preferredRole"]'), 'Preferred job title');
  preferredRole.value = 'Product Designer';
  preferredRole.dispatchEvent(new Event('input', {bubbles:true}));
  if (document.querySelector('.af-content [name="firstName"]')) throw new Error('Personal information appeared on the preferences page');
  await openSettingsPage('/settings/profile', 'Profile');
  await openProfilePage('personal', 'Personal information');
  if (document.querySelector('.af-content [name="firstName"]')?.value !== 'Updated fixture') {
    throw new Error('The profile draft was lost when switching pages');
  }
  (await until(() => document.querySelector('.af-footer button:enabled'), 'Save profile')).click();
  await atSettingsPage('/settings', 'Settings');
  await openSettingsPage('/settings/profile', 'Profile');
  await openProfilePage('personal', 'Personal information');
  await until(() => document.querySelector('.af-content [name="firstName"]')?.value === 'Updated fixture', 'Saved personal information');
  await openSettingsPage('/settings/profile', 'Profile');
  await openProfilePage('preferences', 'Preferences');
  await until(() => document.querySelector('.af-content [name="preferredRole"]')?.value === 'Product Designer', 'Saved preferences');
  await openSettingsPage('/settings/profile', 'Profile');
  await openSettingsPage('/settings', 'Settings');

  await chrome.storage.local.set({documentSettings:{selectedModules:['job','resume','coverLetter']}});
  await openSettingsPage('/settings/ai', 'AI settings');
  for (const [route, heading] of [
    ['/settings/ai/resume-generation', 'Resume Generation'], ['/settings/ai/autofill', 'Autofill'],
    ['/settings/ai/candidate', 'Candidate Form'], ['/settings/ai/prompt', 'Prompt settings'],
  ]) {
    await openSettingsPage(route, heading);
    if (route === '/settings/ai/prompt') {
      const outputs = await until(() => document.querySelector('.generation-module-options input:enabled') &&
        [...document.querySelectorAll('.generation-module-options label')], 'Document outputs');
      const structure = JSON.parse(document.querySelector('textarea[aria-label="Final JSON structure"]').value);
      if (outputs.map(label => label.textContent.trim()).join(',') !== 'Resume,Cover letter' ||
          outputs.some(label => !label.querySelector('input').checked) || Object.hasOwn(structure, 'job') ||
          [...document.querySelectorAll('.prompt-views button')].some(button => button.textContent.trim() === 'JD')) {
        throw new Error('Prompt settings should show only document outputs and their JSON structure');
      }
    }
    await openSettingsPage('/settings/ai', 'AI settings');
  }
  await openSettingsPage('/settings', 'Settings');
  for (const [route, heading] of [
    ['/settings/keywords', 'Keyword highlights'], ['/settings/keyboard', 'Keyboard shortcuts'],
    ['/settings/other', 'Other'], ['/settings/supabase', 'Supabase account'],
  ]) {
    await openSettingsPage(route, heading);
    await openSettingsPage('/settings', 'Settings');
  }
  const tabs = await chrome.tabs.query({});
  if (tabs.some(tab => tab.url?.startsWith(chrome.runtime.getURL('options.html')))) throw new Error('The full-page tracker opened in a tab');
  return true;
}

async function waitForTarget(send, matches, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const {targetInfos} = await send('Target.getTargets', {filter:[{}]});
    const target = targetInfos.find(matches);
    if (target) return target;
    await delay(60);
  }
  throw new Error(label + ' target unavailable');
}

async function evaluate(send, sessionId, expression, userGesture = false) {
  const result = await send('Runtime.evaluate', {expression,awaitPromise:true,returnByValue:true,userGesture},sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}

async function waitForValue(send, sessionId, expression, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if (await evaluate(send, sessionId, expression)) return;
    } catch (error) {
      if (!/execution context was destroyed|cannot find default execution context/i.test(error.message)) throw error;
    }
    await delay(60);
  }
  throw new Error(label + ' unavailable');
}

async function checkPackage(send, name, scratch) {
  const install = await send('Extensions.loadUnpacked', { path: path.join(distRoot, name) });
  const base = 'chrome-extension://' + install.id + '/';
  const directory = path.join(scratch, name);
  await mkdir(directory);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  const {targetId} = await send('Target.createTarget', {url:'about:blank',forTab:true});
  try {
    const worker = await waitForTarget(send, target => target.url === base + 'service-worker.js', 'Extension worker');
    const {sessionId:workerSession} = await send('Target.attachToTarget', {targetId:worker.targetId,flatten:true});
    await waitForValue(send, workerSession, 'globalThis.chrome?.sidePanel?.getPanelBehavior().then(value => value.openPanelOnActionClick)', 'Native toolbar behavior');
    await evaluate(send, workerSession, `(() => {
      const fetchOriginal = globalThis.fetch;
      globalThis.resumeParserSmokeRequests = 0;
      globalThis.fetch = (input, options) => {
        if (input !== 'https://www.speedyapply.com/api/ext/resume') return fetchOriginal(input, options);
        globalThis.resumeParserSmokeRequests++;
        return Promise.resolve(new Response(null, { status: 504, headers: { 'Retry-After': '0' } }));
      };
    })()`);
    await send('Extensions.triggerAction', {id:install.id,targetId});
    const panel = await waitForTarget(send, target => target.type === 'page' && target.url === base + 'sidepanel.html', 'Native side panel');
    const {sessionId} = await send('Target.attachToTarget', {targetId:panel.targetId,flatten:true});
    await waitForValue(send, sessionId, '!!document.querySelector(".supabase-landing form")', 'Sign-in form');
    await send('Emulation.setDeviceMetricsOverride', {width:820,height:940,deviceScaleFactor:1,mobile:false}, sessionId);
    await evaluate(send, sessionId, '(' + exerciseRecords.toString() + ')()', true);
    if (await evaluate(send, workerSession, 'globalThis.resumeParserSmokeRequests') !== 2) {
      throw new Error('The resume parser should retry once, then let the profile keep the file locally');
    }
    await send('Emulation.clearDeviceMetricsOverride', {}, sessionId);

    const preview = await waitForTarget(send, target => target.type === 'page' && target.url.startsWith(base + 'preview.html?owner='), 'Resume Studio');
    const {sessionId:previewSession} = await send('Target.attachToTarget', {targetId:preview.targetId,flatten:true});
    const settingsButton = 'document.querySelector(".resume-studio-topbar .workspace-profile-avatar")';
    await waitForValue(send, previewSession, '!!' + settingsButton, 'Resume Studio profile button');
    for (const width of [1360, 760]) {
      await send('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:false}, previewSession);
      const layout = await evaluate(send, previewSession, `(() => {
        const page = document.querySelector('.preview-web-page').getBoundingClientRect();
        const studio = document.querySelector('.resume-web-layout').getBoundingClientRect();
        const topbar = document.querySelector('.resume-studio-topbar').getBoundingClientRect();
        return {
          navigation: !!document.querySelector('.autofill-web-nav, .workspace-sidebar-toggle, .workspace-breadcrumb'),
          fullWidth: Math.abs(studio.left - page.left) <= 1 && Math.abs(studio.width - page.width) <= 1,
          toolbarAboveEditor: topbar.bottom <= studio.top,
        };
      })()`);
      if (layout.navigation || !layout.fullWidth || !layout.toolbarAboveEditor) {
        throw new Error('Resume Studio layout failed at ' + width + ' CSS pixels: ' + JSON.stringify(layout));
      }
    }
    await evaluate(send, previewSession, settingsButton + '.click()', true);
    await waitForValue(send, sessionId, 'location.hash === "#/settings/profile" && !!document.querySelector(".native-panel-settings .af-profile")', 'Profile settings from Resume Studio');
    if (await evaluate(send, previewSession, 'location.href') !== preview.url) throw new Error('Resume Studio navigated away from its preview');
    await evaluate(send, sessionId, 'location.hash = "#/settings/supabase"');
    const signOut = '[...document.querySelectorAll(".native-panel-settings button")].find(button => button.textContent === "Sign out")';
    await waitForValue(send, sessionId, '!!' + signOut, 'Supabase sign-out button');
    await evaluate(send, sessionId, signOut + '.click()', true);
    await waitForValue(send, sessionId, '!!document.querySelector(".supabase-landing form") && !document.querySelector("#at-reference-dock")', 'Sign-in after signing out');
    for (let attempt = 0; attempt < 100; attempt++) {
      const file = (await readdir(directory)).find(file => file.endsWith('.json'));
      if (file) {
        const data = JSON.parse(await readFile(path.join(directory, file), 'utf8'));
        const record = data.applications.find(item => item.company === 'Build Review');
        if (record?.company !== 'Build Review' || record?.role !== 'Designer' || record?.status !== 'applied') throw new Error('Downloaded JSON does not match the imported record');
        console.log(name + ' passed Chrome sidebar, application dates, CSV import, JSON download, Resume Studio, settings, and account checks.');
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
