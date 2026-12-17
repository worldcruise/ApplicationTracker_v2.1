import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { mountBrowseJobs } from '#runtime/studio/browse-jobs-view.js';
import { mountDockDashboard } from '#runtime/studio/dock-dashboard-view.js';
import { JOB_BOARDS, boardSearchesKey, boardUrlKey } from '#runtime/studio/job-boards.js';
import { jobrightPage } from '#runtime/studio/jobright-page.js';
import { resolveJobrightApplication } from '#runtime/studio/jobright-redirects.js';
import { runJobright } from '#runtime/studio/jobright-run.js';
import { isJobrightList } from '#runtime/studio/jobright-browser.js';
import { dockFixture, event } from './helpers/dock-records-fixture.mjs';

test('the dashboard opens each saved board URL and switches to that native view', async t => {
  const { browser, storage, tabs, deps, request } = await dockFixture(t);
  browser.runtime.sendMessage = async ({ operation, payload }) => ({
    ok: true, result: operation === 'DASHBOARD_STATE' ? { candidate: await deps.profiles.bootstrap() } : await request(operation, payload),
  });
  const window = new Window({ url: 'chrome-extension://test/sidepanel.html' });
  t.after(() => window.happyDOM.abort());
  const saved = 'https://jobright.ai/jobs/explore?conversation_id=conv-example';
  await browser.storage.local.set({ [boardUrlKey('jobright')]: saved });
  const dock = mountDockDashboard(window.document.body, { browser, privateStorage: storage });
  t.after(() => dock.close());
  await dock.ready;
  assert.deepEqual([...dock.root.querySelectorAll('[data-job-board]')].map(node => node.textContent), ['LinkedIn', 'HiringCafe', 'Jobright AI']);
  for (const board of JOB_BOARDS) {
    dock.showDashboard();
    dock.root.querySelector('.rd-browse').open = true;
    dock.root.querySelector(`[data-job-board="${board.id}"]`).click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dock.root.dataset.dockView, 'browse');
    assert.equal(dock.root.querySelector('#browse-title').textContent, board.name);
    assert.equal(tabs.at(-1).url, board.id === 'jobright' ? saved : board.url);
    assert.equal(dock.root.querySelector('[data-jobright]').hidden, board.id !== 'jobright');
  }
});

test('the native dock gates job actions on profile setup and Jobright rechecks before reading the page', async t => {
  const { browser, storage, tabs, deps } = await dockFixture(t);
  const configured = await deps.profiles.bootstrap();
  const window = new Window({ url: 'chrome-extension://dock-test/sidepanel.html' });
  t.after(() => window.happyDOM.abort());
  let candidate = null, queries = 0;
  const openedSettings = [];
  browser.runtime.sendMessage = async message => {
    if (message.type === 'native-panel:navigate') openedSettings.push(message.view);
    return { ok: true, result: { candidate, jobs: [], applications: [] } };
  };
  browser.tabs.query = async () => { queries++; return []; };
  const dock = mountDockDashboard(window.document.body, { browser, privateStorage: storage });
  t.after(() => dock.close());
  const find = selector => dock.root.querySelector(selector);
  const apply = find('[data-action="Apply to Job"]');
  const queue = find('[data-action="Job Queues"]');
  const jobright = find('[data-job-board="jobright"]');
  await dock.ready;
  assert.equal(find('#rd-profile-setup').hidden, false);
  assert.equal(find('[data-action="Profile setup"]').disabled, false);
  assert.equal(find('.rd-action-browse').getAttribute('aria-disabled'), 'true');
  assert.ok([apply, queue, jobright].every(button => button.disabled));
  find('[data-action="Profile setup"]').click();
  assert.deepEqual(openedSettings, ['/settings/profile']);
  await Promise.all([dock.showApply(), dock.showApplications('queue'), dock.showMeetings()]);
  assert.equal(dock.root.dataset.dockView, 'dashboard');
  assert.equal(queries, 0);

  candidate = configured;
  await browser.storage.local.set({ profile: candidate.profile });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok([apply, queue, jobright].every(button => !button.disabled));
  assert.equal(find('#rd-profile-setup').hidden, true);
  jobright.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tabs.length, 1);
  assert.equal(dock.root.dataset.dockView, 'browse');
  const start = find('[data-start]'), queriesBeforeStart = queries;
  assert.equal(start.disabled, false);

  candidate = null;
  start.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queries, queriesBeforeStart, 'A missing profile must block processing before Jobright is read');
  assert.equal(dock.root.dataset.dockView, 'dashboard');
  assert.equal(find('#dock-browse-jobs'), null);
  assert.ok([apply, queue, jobright].every(button => button.disabled));
  assert.equal(find('#rd-profile-setup').hidden, false);
});

test('Jobright stops the run when the profile disappears instead of counting each listing', async () => {
  const calls = [], lookedUp = [], notices = [];
  const signal = new AbortController().signal;
  const profileError = Object.assign(Error('Create a candidate profile in Settings.'), { code: 'CANDIDATE_REQUIRED' });
  await assert.rejects(runJobright({
    signal,
    page: async command => { calls.push(command); return { rows: [{ id: 'first', company: 'First Company' }, { id: 'second', company: 'Second Company' }] }; },
    lookup: async job => { lookedUp.push(job.jobId); throw profileError; },
    save: async () => assert.fail('No jobs can be saved without a profile'),
    notify: value => notices.push(value),
  }), { code: profileError.code });
  assert.deepEqual(calls, ['start']);
  assert.deepEqual(lookedUp, ['first']);
  assert.deepEqual(notices, []);
});

test('Browse Jobs keeps recent searches above the URL form and reopens them across panel sessions', async t => {
  const { browser } = await dockFixture(t);
  const window = new Window({ url: 'chrome-extension://test/sidepanel.html' });
  t.after(() => window.happyDOM.abort());
  const tabs = [], updated = event(), activated = event();
  let activeId;
  browser.tabs = {
    onActivated: activated, onUpdated: updated,
    async query({ active } = {}) { return tabs.filter(tab => !active || tab.id === activeId).map(tab => ({ ...tab, active: tab.id === activeId })); },
    async create({ url }) { const tab = { id: tabs.length + 1, url }; tabs.push(tab); activeId = tab.id; return tab; },
    async update(id) { activeId = id; return tabs.find(tab => tab.id === id); },
  };
  const host = window.document.body;
  const jobright = JOB_BOARDS.find(board => board.id === 'jobright');
  const linkedIn = JOB_BOARDS.find(board => board.id === 'linkedin');
  const options = { browser, onApply: async () => {}, onDashboard: () => {} };
  let view = mountBrowseJobs(host, options);
  t.after(() => view.close());
  const find = selector => host.querySelector(selector);
  const visibleSearches = () => [...host.querySelectorAll('[data-search-url]')].map(button => button.dataset.searchUrl);
  const eventually = async predicate => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('The Browse Jobs view did not update.');
  };
  const submit = url => {
    find('#browse-list-url').value = url;
    find('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  };
  const search = 'https://jobright.ai/jobs/search?keyword=Engineer';
  const chat = 'https://jobright.ai/jobs/explore?conversation_id=conv-history';
  await view.show(jobright, false);
  assert.deepEqual(visibleSearches(), [jobright.url]);
  assert.equal(find('#dock-browse-jobs').firstElementChild, find('.browse-toast'));

  submit(search);
  await eventually(() => visibleSearches()[0] === search && !find('button[type=submit]').disabled);
  assert.equal(find('#browse-toast-message').textContent, 'Search saved and opened.');
  submit(chat);
  await eventually(() => visibleSearches()[0] === chat && !find('button[type=submit]').disabled);
  assert.deepEqual(visibleSearches(), [chat, search]);
  find('[data-history-toggle]').click();
  assert.deepEqual(visibleSearches(), [chat, search, jobright.url]);
  find(`[data-search-url="${search}"]`).click();
  await eventually(() => visibleSearches()[0] === search && !find('button[type=submit]').disabled);
  assert.equal(activeId, 1);
  assert.equal((await browser.storage.local.get(boardUrlKey('jobright')))[boardUrlKey('jobright')], search);

  const visited = 'https://jobright.ai/jobs/search?keyword=Platform';
  tabs[0].url = visited + '&currentJobId=123';
  updated.emit(1, { url: tabs[0].url }, { ...tabs[0], active: true });
  await eventually(() => visibleSearches()[0] === visited);
  const saved = (await browser.storage.local.get(boardSearchesKey('jobright')))[boardSearchesKey('jobright')];
  assert.deepEqual(saved, [visited, search, chat, jobright.url]);

  submit('https://employer.test/jobs');
  assert.equal(find('#browse-list-url').getAttribute('aria-invalid'), 'true');
  assert.match(find('#browse-toast-message').textContent, /HTTPS URL on Jobright AI/);
  find('[data-dismiss-toast]').click();
  assert.equal(find('.browse-toast').hidden, true);

  await view.show(linkedIn, false);
  assert.deepEqual(visibleSearches(), [linkedIn.url]);
  tabs[0].url = 'https://jobright.ai/jobs/info/123';
  view.close();
  view = mountBrowseJobs(host, options);
  await view.show(jobright, false);
  assert.deepEqual(visibleSearches(), [visited, search]);
  assert.equal(find('#browse-list-url').value, search);
});

function jobrightFixture(t, listings, { explore = false, fetchPosting = async () => { throw Error('Unexpected posting request'); } } = {}) {
  const url = explore ? 'https://jobright.ai/jobs/explore?conversation_id=conv-example' : 'https://jobright.ai/jobs/recommend';
  const window = new Window({ url, settings: { disableJavaScriptEvaluation: true } });
  const { document } = window;
  window.HTMLElement.prototype.getClientRects = () => [{}];
  window.SVGElement.prototype.getClientRects = () => [{}];
  t.after(() => window.happyDOM.abort());
  document.body.innerHTML = explore
    ? '<section><div data-index="0"><article><button>Already Applied</button></article></div></section><main class="index_results-scroll__fixture"></main>'
    : '<main data-newuser-touring-list></main>';
  const chatButton = document.querySelector('section button');
  if (chatButton) chatButton.onclick = () => assert.fail('Controls in the chat transcript are not job cards.');
  const list = document.querySelector('main'), actions = [];
  function add([id, company, originalUrl]) {
    const card = document.createElement(explore ? 'article' : 'div');
    if (explore) card.className = 'index_card__fixture';
    else {
      card.className = 'job-card-flag-classname index_job-card__fixture';
      card.setAttribute('data-newuser-touring-job-id', id);
    }
    card.innerHTML = '<button>Apply Now</button><svg aria-label="more-options"></svg>';
    card.__reactFiber$fixture = { return: { memoizedProps: { data: {
      jobResult: { jobId: id, jobTitle: 'Engineer', originalUrl, jobSummary: 'Build and maintain services.',
        coreResponsibilities: ['Ship reliable infrastructure.'], qualifications: { mustHave: ['Experience with SQL.'], preferredHave: ['Experience with Go.'] } },
      companyResult: { companyName: company },
    } } } };
    card.querySelector('button').onclick = () => assert.fail('Never use the employer Apply Now action.');
    card.querySelector('svg').onclick = () => {
      const dropdown = document.createElement('div');
      dropdown.className = 'index_job-card-more-dropdown__fixture';
      for (const [action, label] of [['remove', 'Remove From List'], ['applied', 'Already Applied']]) {
        const item = document.createElement('button');
        item.textContent = label;
        item.onclick = () => { actions.push([action, id]); dropdown.remove(); card.remove(); };
        dropdown.append(item);
      }
      document.body.append(dropdown);
    };
    if (explore) {
      const item = document.createElement('div');
      item.dataset.index = String(list.children.length);
      item.append(card);
      list.append(item);
    } else list.append(card);
  }
  listings.forEach(add);
  const inject = new Function('window', 'document', 'location', 'getComputedStyle', 'MouseEvent', 'fetch', 'args',
    `return (${jobrightPage.toString()})(...args);`);
  const page = (...args) => inject(window, document, window.location, window.getComputedStyle.bind(window), window.MouseEvent, fetchPosting, args);
  return { page, actions, document, list, add, window };
}

test('Jobright saves verified jobs, skips local and session duplicates, and uses tracking-only actions', async t => {
  const app = await dockFixture(t);
  const fixture = jobrightFixture(t, [
    ['duplicate', '  EXISTING\tcompany  ', 'https://jobs.example.test/duplicate'],
    ['excluded', 'Filter Company', 'https://jobs.example.test/redirect'],
    ['good', 'New Company', 'https://jobs.example.test/good'],
    ['repeat', 'NEW  COMPANY', 'https://jobs.example.test/repeat'],
    ['missing', 'No Link Company', ''],
    ['failed', 'Failing Company', 'https://jobs.example.test/failed'],
  ]);
  const signal = new AbortController().signal;
  const opened = [], checked = [], notices = [];
  const injected = async (command, options) => {
    if (command === 'track' && options.action === 'applied') {
      const state = await app.request('DOCK_RECORDS_STATE');
      assert.ok(state.jobs.some(job => job.jobrightId === options.id), 'The queue save must precede the applied action.');
    }
    return fixture.page(command, options);
  };
  const totals = await runJobright({
    page: injected, signal, pause: async () => {},
    lookup: input => app.request('JOBRIGHT_CHECK_COMPANY', input),
    save: input => input.jobId === 'failed' ? Promise.reject(Error('Save failed.')) : app.request('JOBRIGHT_SAVE_JOB', input),
    resolve: async url => {
      checked.push(url);
      if (!url) throw Error('The original application URL is missing.');
      return url.endsWith('/redirect') ? { platform: 'Indeed' } : { url };
    },
    open: async url => opened.push(url), notify: item => notices.push(item.message),
  });
  assert.deepEqual(totals, { reviewed: 6, saved: 1, removed: 3, attention: 2 });
  assert.deepEqual(fixture.actions, [['remove', 'duplicate'], ['remove', 'excluded'], ['applied', 'good'], ['remove', 'repeat']]);
  assert.deepEqual(checked, ['https://jobs.example.test/redirect', 'https://jobs.example.test/good', '', 'https://jobs.example.test/failed']);
  assert.deepEqual(opened, ['https://jobs.example.test/good']);
  assert.ok(notices.includes('EXISTING company already exists.'));
  assert.ok(notices.includes('Filter Company skipped — application redirects to Indeed.'));
  assert.ok(notices.some(item => item.includes('Failing Company') && item.includes('Save failed.')));
  assert.ok(notices.some(item => item.includes('No Link Company') && item.includes('URL is missing.')));
  assert.ok(fixture.document.querySelector('[data-newuser-touring-job-id="failed"]'));

  const state = await app.request('DOCK_RECORDS_STATE');
  assert.equal(state.applications.length, 1);
  assert.equal(state.jobs.length, 1);
  const [saved] = state.jobs;
  assert.equal(saved.salary, null);
  assert.equal(saved.url, opened[0]);
  assert.equal(saved.applicationUrl, opened[0]);
  assert.equal(saved.sourceUrl, 'https://jobright.ai/jobs/info/good');
  assert.equal(saved.description, 'Build and maintain services.\n\nResponsibilities\n• Ship reliable infrastructure.\n\nRequired qualifications\n• Experience with SQL.\n\nPreferred qualifications\n• Experience with Go.');
});

test('Explore processes the conversation’s job cards and loads further results without leaving the chat', async t => {
  const app = await dockFixture(t), detailed = [], notices = [];
  const employerUrl = 'https://jobs.example.test/explore';
  const fixture = jobrightFixture(t, [
    ['duplicate', 'Existing Company', 'https://jobs.example.test/duplicate'],
    ['blocked', 'Filter Company', 'https://www.linkedin.com/jobs/blocked'],
    ['explore', 'Explore Company', ''],
  ], { explore: true, async fetchPosting(path, options) {
    detailed.push(path);
    assert.equal(options.credentials, 'same-origin');
    const jobResult = {
      jobId: 'explore', jobTitle: 'Engineer', originalUrl: employerUrl, jobSummary: 'Design service infrastructure.',
      coreResponsibilities: ['Build deployment systems.'], qualifications: { mustHave: ['Experience with SQL.'] },
    };
    const dataSource = { jobResult, companyResult: { companyName: 'Explore Company' } };
    return new Response(`<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { dataSource } } })}</script>`);
  } });
  assert.ok(isJobrightList(fixture.window.location.href));
  assert.ok(isJobrightList('https://jobright.ai/jobs/liked'));
  fixture.list.addEventListener('scroll', () => {
    fixture.add(['next', 'Second Batch Co', 'https://jobs.example.test/next']);
  }, { once: true });
  let listKey;
  const totals = await runJobright({
    async page(command, options) {
      if (command === 'track' && options.action === 'applied') {
        const state = await app.request('DOCK_RECORDS_STATE');
        assert.ok(state.jobs.find(job => job.jobrightId === options.id));
      }
      const response = await fixture.page(command, { ...options, listKey });
      listKey ||= response.listKey;
      return response;
    },
    lookup: input => app.request('JOBRIGHT_CHECK_COMPANY', input),
    save: input => app.request('JOBRIGHT_SAVE_JOB', input),
    resolve: async url => url.startsWith('https://www.linkedin.com/') ? { platform: 'LinkedIn' } : { url },
    notify: item => notices.push(item.message), signal: new AbortController().signal, pause: async () => {},
  });
  assert.deepEqual(fixture.actions, [['remove', 'duplicate'], ['remove', 'blocked'], ['applied', 'explore'], ['applied', 'next']]);
  assert.deepEqual(detailed, ['/jobs/info/explore']);
  assert.deepEqual(totals, { reviewed: 4, saved: 2, removed: 2, attention: 0 });
  assert.ok(notices.includes('Filter Company skipped — application redirects to LinkedIn.'));
  assert.equal(fixture.window.location.pathname, '/jobs/explore');
  assert.equal(fixture.window.location.search, '?conversation_id=conv-example');
  const state = await app.request('DOCK_RECORDS_STATE');
  const saved = state.jobs.find(job => job.jobrightId === 'explore');
  assert.equal(saved.url, employerUrl);
  assert.equal(saved.sourceUrl, 'https://jobright.ai/jobs/info/explore');
  assert.match(saved.description, /Build deployment systems\./);
  assert.equal(state.applications.length, 1);

  fixture.add(['other', 'Other Company', 'https://jobs.example.test/other']);
  fixture.window.history.replaceState(null, '', '/jobs/explore?conversation_id=conv-other');
  await assert.rejects(fixture.page('track', { id: 'other', action: 'remove', listKey }), /list changed/i);
  assert.equal(fixture.actions.length, 4);
});

test('duplicate detection checks cloud records and the saved Jobright ID survives a worker restart', async t => {
  const app = await dockFixture(t);
  app.deps.readCloudRecords = async () => ({ companies: [' Cloud Co '] });
  app.restart();
  assert.deepEqual(await app.request('JOBRIGHT_CHECK_COMPANY', { company: 'CLOUD CO', jobId: 'cloud' }), { status: 'duplicate' });
  const entries = await Promise.all(['first', 'second'].map(jobId => app.request('JOBRIGHT_SAVE_JOB', {
    jobId, company: 'Concurrent Company', role: 'Engineer', description: 'Improve distributed systems.', url: `https://jobs.example.test/${jobId}`,
  })));
  assert.deepEqual(entries.map(entry => entry.status), ['created', 'duplicate']);
  app.restart();
  assert.deepEqual(await app.request('JOBRIGHT_CHECK_COMPANY', { company: 'Concurrent Company', jobId: 'first' }), { status: 'saved', id: entries[0].id });
  assert.deepEqual(await app.request('JOBRIGHT_CHECK_COMPANY', { company: 'Concurrent Company', jobId: 'second' }), { status: 'duplicate' });
});

test('redirect validation checks direct, HTTP-chain, and HTML refresh destinations', async t => {
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const webRequest = { onBeforeRequest: event(), onBeforeRedirect: event() };
  const browser = { runtime: { getURL: () => 'chrome-extension://test/' }, webRequest };
  const response = (url, body = 'Open position') => {
    const value = new Response(body, { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(value, 'url', { value: url });
    return value;
  };
  const fetchPage = async (url, { credentials }) => {
    assert.equal(credentials, 'omit');
    if (url.endsWith('/chain')) {
      webRequest.onBeforeRequest.emit({ initiator: 'chrome-extension://test', requestId: '1', method: 'GET', url });
      webRequest.onBeforeRedirect.emit({ requestId: '1', redirectUrl: 'https://jobs.ziprecruiter.com/posted' });
      return response('https://jobs.lever.co/employer/role');
    }
    if (url.endsWith('/refresh')) return response(url, '<html><head><meta http-equiv="refresh" content="0; url=https://uk.indeed.com/job"></head></html>');
    if (url.endsWith('/script-redirect')) return response(url, '<script>window.location.replace("https://www.linkedin.com/jobs/");</script>');
    return response(url);
  };
  const check = url => resolveJobrightApplication(url, { browser, fetchPage, document: window.document, signal: new AbortController().signal });
  assert.deepEqual(await check('https://jobs.linkedin.com./apply'), { platform: 'LinkedIn' });
  assert.deepEqual(await check('https://employer.test/chain'), { platform: 'ZipRecruiter' });
  assert.deepEqual(await check('https://employer.test/refresh'), { platform: 'Indeed' });
  assert.deepEqual(await check('https://employer.test/script-redirect'), { platform: 'LinkedIn' });
  for (const url of ['https://boards.greenhouse.io/team/jobs/1?ref=source', 'https://jobs.ashbyhq.com/team/123', 'https://employer.wd1.myworkdayjobs.com/jobs/1', 'https://jobs.lever.co/team/123', 'https://linkedin.com.employer.test/jobs/1']) {
    assert.deepEqual(await check(url), { url });
  }
  await assert.rejects(check('https://jobright.ai/jobs/info/example'), /external employer URL/);
});
