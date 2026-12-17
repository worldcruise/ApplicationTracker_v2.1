import { boardSearchUrl, boardUrl, readBoardSearches, saveBoardSearch } from '../../modules/job-capture/job-boards.js';
import { resolveJobrightApplication } from '../../modules/job-capture/jobright-redirects.js';
import { runJobright } from '../../modules/job-capture/jobright-run.js';
import { createJobrightPage, isJobrightList } from '../../platform/chrome/jobright-browser.js';

const openPreference = 'browse-jobs:jobright-open-application';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function describeSearch(board, value) {
  const url = new URL(value);
  const query = ['keywords', 'keyword', 'q', 'query', 'jobTitle'].map(key => url.searchParams.get(key)?.trim()).find(Boolean);
  const route = url.pathname.split('/').filter(Boolean).at(-1);
  const conversation = board.id === 'jobright' && route === 'explore' && url.searchParams.get('conversation_id');
  const titles = { recommend: 'Recommended jobs', search: 'Job search', liked: 'Liked jobs', explore: conversation ? 'Explore chat' : 'Explore jobs' };
  const title = board.id === 'jobright' && Object.hasOwn(titles, route) ? titles[route] : 'Job search';
  return {
    name: query || title,
    address: `${url.hostname.replace(/^www\./, '')}${url.pathname}${conversation ? ` · …${conversation.slice(-8)}` : url.search + url.hash}`,
  };
}

export function mountBrowseJobs(host, { browser, onDashboard, onApply, onProfileRequired }) {
  const document = host.ownerDocument;
  host.innerHTML = `
    <section id="dock-browse-jobs" aria-labelledby="browse-title">
      <div class="browse-toast" hidden>
        <p id="browse-toast-message"></p>
        <button type="button" data-dismiss-toast aria-label="Dismiss notification">×</button>
      </div>
      <span class="visually-hidden" data-announcement role="status" aria-atomic="true"></span>
      <header class="browse-heading">
        <button type="button" data-back>Dashboard</button>
        <h1 id="browse-title" tabindex="-1"></h1>
      </header>
      <section class="browse-card browse-history" aria-labelledby="browse-history-title">
        <header class="browse-card-heading">
          <h2 id="browse-history-title">Recent searches</h2>
          <button type="button" data-history-toggle aria-controls="browse-history" aria-expanded="false" hidden></button>
        </header>
        <ul id="browse-history"></ul>
      </section>
      <form class="browse-card browse-url-form" novalidate>
        <label for="browse-list-url">Job list URL</label>
        <div class="browse-controls">
          <input type="url" id="browse-list-url" required spellcheck="false" autocomplete="off" aria-errormessage="browse-toast-message" placeholder="Paste a job list URL">
          <button type="submit">Save and open</button>
        </div>
      </form>
      <section class="browse-card browse-processing" data-jobright aria-labelledby="browse-processing-title" hidden>
        <div class="browse-card-heading"><h2 id="browse-processing-title">Process jobs</h2></div>
        <label class="browse-preference"><input type="checkbox" data-open-application> Open Application Page</label>
        <div class="browse-controls browse-run-controls">
          <button type="button" data-start>Start processing</button>
          <button type="button" data-stop hidden>Stop</button>
        </div>
        <p data-summary role="status" hidden></p>
        <dl class="browse-stats" hidden>
          <div><dt>Reviewed</dt><dd data-count="reviewed">0</dd></div>
          <div><dt>Saved</dt><dd data-count="saved">0</dd></div>
          <div><dt>Removed</dt><dd data-count="removed">0</dd></div>
          <div><dt>Need attention</dt><dd data-count="attention">0</dd></div>
        </dl>
      </section>
      <section class="browse-card browse-activity" data-activity aria-labelledby="browse-activity-title" hidden>
        <div class="browse-card-heading"><h2 id="browse-activity-title">Run activity</h2></div>
        <ol data-log aria-label="Jobright activity"></ol>
      </section>
      <section class="browse-card browse-manual" data-manual aria-labelledby="browse-capture-title" hidden>
        <div class="browse-card-heading"><h2 id="browse-capture-title">Capture a listing</h2></div>
        <p>Open a listing on this board, then capture it through Apply to Job.</p>
        <button type="button" data-capture>Apply to Job</button>
      </section>
    </section>`;
  const root = host.firstElementChild;
  const find = selector => root.querySelector(selector);
  const form = find('form'), urlInput = find('#browse-list-url'), title = find('h1');
  const history = find('#browse-history'), historyToggle = find('[data-history-toggle]');
  const preference = find('[data-open-application]'), startButton = find('[data-start]'), stopButton = find('[data-stop]');
  const captureButton = find('[data-capture]');
  const summary = find('[data-summary]'), stats = find('.browse-stats'), activity = find('[data-activity]');
  const statValues = [...stats.querySelectorAll('[data-count]')];
  const log = find('[data-log]'), toast = find('.browse-toast'), toastText = find('#browse-toast-message');
  const announcement = find('[data-announcement]');
  let board, tabId, running, opening = false, closed = false, revision = 0, toastTimer, tabTimer;
  let searches = [], selectedUrl = '', expanded = false, profileRequired = false;
  const currentView = current => !closed && revision === current;

  function dismissToast() {
    clearTimeout(toastTimer);
    toast.hidden = true;
    announcement.textContent = '';
  }

  function alert(message, tone = 'info', record = false) {
    if (closed) return;
    clearTimeout(toastTimer);
    toastText.textContent = message;
    announcement.textContent = message;
    toast.dataset.tone = tone;
    toast.hidden = false;
    toastTimer = setTimeout(dismissToast, 6500);
    if (!record) return;
    activity.hidden = false;
    const line = document.createElement('li');
    line.textContent = message;
    line.dataset.tone = tone;
    log.prepend(line);
    if (log.children.length > 100) log.lastElementChild.remove();
  }

  function renderSearches() {
    const hasMore = searches.length > 2;
    const focused = history.contains(document.activeElement) ? document.activeElement.dataset.searchUrl : '';
    historyToggle.hidden = !hasMore;
    historyToggle.textContent = expanded ? 'Show less' : `Show all (${searches.length})`;
    historyToggle.setAttribute('aria-expanded', String(expanded));
    const rows = (expanded ? searches : searches.slice(0, 2)).map(url => {
      const { name, address } = describeSearch(board, url);
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.searchUrl = url;
      button.setAttribute('aria-current', String(url === selectedUrl));
      button.title = url;
      const copy = document.createElement('span');
      const heading = document.createElement('strong'), link = document.createElement('small');
      heading.textContent = name;
      link.textContent = address;
      copy.append(heading, link);
      button.append(copy);
      item.append(button);
      return item;
    });
    history.replaceChildren(...rows);
    busy();
    if (focused) [...history.querySelectorAll('button:enabled')].find(button => button.dataset.searchUrl === focused)?.focus({ preventScroll: true });
  }

  function busy() {
    const active = !!running;
    for (const button of root.querySelectorAll('button[type=submit], [data-search-url], [data-start]')) button.disabled = active || opening || profileRequired;
    stopButton.hidden = !active;
    stopButton.disabled = running?.signal.aborted ?? false;
    preference.disabled = active || profileRequired;
    historyToggle.disabled = captureButton.disabled = urlInput.disabled = profileRequired;
    urlInput.readOnly = active || opening;
  }

  async function rememberTab(tab, current) {
    const url = boardSearchUrl(board, tab?.url || tab?.pendingUrl);
    if (!url || url === selectedUrl) return;
    const state = await saveBoardSearch(browser, board, url);
    if (!currentView(current)) return;
    selectedUrl = url;
    searches = state.searches;
    renderSearches();
  }

  function watchActiveTab(id) {
    if (!board || host.hidden || opening || closed || profileRequired) return;
    clearTimeout(tabTimer);
    const current = revision;
    tabTimer = setTimeout(async () => {
      try {
        const [tab] = await browser.tabs.query({ active: true });
        if (currentView(current) && !host.hidden && !opening && !profileRequired && tab?.id === id) await rememberTab(tab, current);
      } catch (error) { if (currentView(current)) alert(error.message, 'warning'); }
    }, 350);
  }
  const tabActivated = ({ tabId }) => watchActiveTab(tabId);
  const tabUpdated = (id, changes, tab) => { if (tab.active && (changes.url || changes.status === 'complete')) watchActiveTab(id); };
  browser.tabs.onActivated?.addListener(tabActivated);
  browser.tabs.onUpdated?.addListener(tabUpdated);

  async function openBoard(url, current, tabs, preferred = false) {
    if (!currentView(current)) return;
    const open = tabs.find(tab => (tab.pendingUrl || tab.url) === url);
    const tab = open ? await browser.tabs.update(open.id, { active: true }) : await browser.tabs.create({ url, active: true });
    if (!currentView(current)) return;
    tabId = tab.id;
    const state = await saveBoardSearch(browser, board, url, { preferred });
    if (!currentView(current)) return;
    selectedUrl = boardSearchUrl(board, url) || url;
    searches = state.searches;
    urlInput.value = state.url;
    renderSearches();
  }

  async function show(next, activate = false) {
    if (closed || profileRequired) return;
    if (board?.id === next.id && (running || opening)) return;
    if (board?.id !== next.id) {
      running?.abort();
      running = undefined;
      opening = false;
      tabId = undefined;
      selectedUrl = '';
      searches = [];
      expanded = false;
      clearTimeout(tabTimer);
      dismissToast();
      summary.hidden = stats.hidden = activity.hidden = true;
      log.replaceChildren();
    }
    board = next;
    const current = ++revision;
    title.textContent = board.name;
    urlInput.value = next.url;
    find('[data-jobright]').hidden = board.id !== 'jobright';
    find('[data-manual]').hidden = board.id === 'jobright';
    title.focus();
    urlInput.removeAttribute('aria-invalid');
    opening = true;
    renderSearches();
    try {
      const [state, settings, tabs] = await Promise.all([readBoardSearches(browser, next), browser.storage.local.get(openPreference), browser.tabs.query({})]);
      if (!currentView(current)) return;
      urlInput.value = state.url;
      searches = state.searches;
      preference.checked = settings[openPreference] === true;
      renderSearches();
      await rememberTab(tabs.find(tab => tab.active), current).catch(error => {
        if (currentView(current)) alert(error.message, 'warning');
      });
      if (activate) await openBoard(state.url, current, tabs);
    } catch (error) {
      if (currentView(current)) alert(error.message, 'warning');
    } finally {
      if (currentView(current)) { opening = false; busy(); }
    }
  }

  async function request(operation, payload) {
    const reply = await browser.runtime.sendMessage({ version: 1, requestId: crypto.randomUUID(), operation, payload });
    if (!reply?.ok) throw Object.assign(Error(reply?.error?.message || 'The Application Tracker database could not be reached.'), { code: reply?.error?.code });
    return reply.result;
  }

  function showCounts(totals) {
    for (const value of statValues) value.textContent = totals[value.dataset.count];
    stats.hidden = false;
  }

  async function start() {
    if (running || opening || profileRequired || board?.id !== 'jobright') return;
    const controller = new AbortController(), signal = controller.signal, openApplication = preference.checked;
    running = controller;
    log.replaceChildren();
    activity.hidden = stats.hidden = true;
    dismissToast();
    summary.hidden = false;
    summary.textContent = 'Checking your profile…';
    busy();
    async function scrape() {
      const state = await request('DASHBOARD_STATE', {});
      signal.throwIfAborted();
      if (!state?.candidate?.id) throw Object.assign(Error('Set up your profile in Settings before processing jobs.'), { code: 'CANDIDATE_REQUIRED' });
      summary.textContent = 'Reading Jobright listings…';
      let selected;
      for (let attempt = 0; attempt < 12; attempt++) {
        signal.throwIfAborted();
        const tabs = await browser.tabs.query({});
        const isList = tab => isJobrightList(tab.pendingUrl || tab.url);
        selected = tabs.find(tab => tab.active && isList(tab)) || tabs.find(tab => tab.id === tabId && isList(tab));
        if (selected && selected.status !== 'loading') break;
        if (!tabs.some(tab => tab.id === tabId && tab.status === 'loading') && !selected) break;
        await delay(500);
      }
      if (!selected) throw Error('Sign in to Jobright and open a jobs list or Explore chat with results.');
      if (!selected.active) await browser.tabs.update(selected.id, { active: true });
      await rememberTab(selected, revision).catch(error => { if (running === controller) alert(error.message, 'warning'); });
      signal.throwIfAborted();
      summary.textContent = `Processing ${describeSearch(board, selected.pendingUrl || selected.url).name}…`;
      const totals = await runJobright({
        page: createJobrightPage(browser, selected.id), signal,
        lookup: payload => request('JOBRIGHT_CHECK_COMPANY', payload),
        save: payload => request('JOBRIGHT_SAVE_JOB', payload),
        resolve: (url, jobSignal) => resolveJobrightApplication(url, { browser, document, signal: jobSignal }),
        open: openApplication ? url => browser.tabs.create({ url, active: false }) : undefined,
        notify({ message, tone, totals }) {
          if (running !== controller || closed) return;
          showCounts(totals);
          alert(message, tone, true);
        },
      });
      if (running === controller && !closed) {
        summary.textContent = signal.aborted ? 'Processing stopped' : 'Processing complete';
        showCounts(totals);
      }
    }
    try {
      const locks = document.defaultView.navigator.locks;
      if (locks) await locks.request('application-tracker:jobright', { ifAvailable: true }, lock => {
        if (!lock) throw Error('Jobright is already being processed in another side panel.');
        return scrape();
      });
      else await scrape();
    } catch (error) {
      if (running === controller && !closed) {
        summary.textContent = signal.aborted ? 'Processing stopped' : 'Processing paused';
        if (!signal.aborted) alert(error.message, 'warning', true);
        if (!signal.aborted && error?.code === 'CANDIDATE_REQUIRED') {
          profileRequired = true;
          onProfileRequired?.();
        }
      }
    } finally {
      if (running === controller) { running = undefined; busy(); }
    }
  }

  async function chooseSearch(value, entered = false) {
    if (running || opening || !board || profileRequired) return;
    const url = boardUrl(board, value.trim());
    if (!url) {
      urlInput.setAttribute('aria-invalid', 'true');
      alert(`Enter an HTTPS URL on ${board.name}.`, 'warning');
      urlInput.focus();
      return;
    }
    urlInput.removeAttribute('aria-invalid');
    const current = revision;
    opening = true;
    busy();
    try {
      await openBoard(url, current, await browser.tabs.query({}), true);
      if (currentView(current) && entered) alert('Search saved and opened.', 'success');
    } catch (error) { if (currentView(current)) alert(error.message, 'warning'); }
    finally { if (currentView(current)) { opening = false; busy(); } }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void chooseSearch(urlInput.value, true);
  });
  urlInput.addEventListener('input', () => urlInput.removeAttribute('aria-invalid'));
  history.addEventListener('click', event => {
    const button = event.target.closest('button[data-search-url]');
    if (button && !button.disabled) void chooseSearch(button.dataset.searchUrl);
  });
  historyToggle.addEventListener('click', () => { expanded = !expanded; renderSearches(); });
  find('[data-dismiss-toast]').addEventListener('click', dismissToast);
  preference.addEventListener('change', () => {
    void browser.storage.local.set({ [openPreference]: preference.checked }).catch(error => alert(error.message, 'warning'));
  });
  find('[data-back]').addEventListener('click', onDashboard);
  captureButton.addEventListener('click', () => { if (!profileRequired) void onApply().catch(error => alert(error.message, 'warning')); });
  startButton.addEventListener('click', () => { void start(); });
  stopButton.addEventListener('click', () => {
    if (!running) return;
    running.abort();
    summary.textContent = 'Stopping…';
    busy();
  });
  return { show, close() {
    closed = true;
    clearTimeout(toastTimer);
    clearTimeout(tabTimer);
    browser.tabs.onActivated?.removeListener(tabActivated);
    browser.tabs.onUpdated?.removeListener(tabUpdated);
    running?.abort();
  } };
}
