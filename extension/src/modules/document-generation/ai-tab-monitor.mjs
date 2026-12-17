import { withRequestDeadline } from '../../platform/chrome/request-deadline.js';
import { PROVIDER_KEY, normalizeProvider } from '../../platform/provider-chat/chat-providers.mjs';

const labels = { opened: 'Registered', generating: 'Generating', idle: 'Ready' };

export function mountAiTabMonitor(hosts, { browser = globalThis.chrome, pollMs = 3000 } = {}) {
  const doc = hosts[0].ownerDocument, view = doc.defaultView;
  const displays = hosts.map(host => {
    const list = doc.createElement('dl');
    list.className = 'ai-tab-monitor';
    list.setAttribute('aria-label', 'AI tab monitor');
    const values = Object.fromEntries(Object.entries(labels).map(([key, name]) => {
      const cell = doc.createElement('div'), label = doc.createElement('dt'), value = doc.createElement('dd');
      label.textContent = name;
      value.dataset.count = key;
      value.textContent = '—';
      cell.append(label, value);
      list.append(cell);
      return [key, value];
    }));
    const controls = doc.createElement('div'), feedback = doc.createElement('p');
    controls.className = 'ai-tab-controls';
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    const buttons = ['remove', 'add'].map(action => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = action === 'add' ? '+' : '−';
      button.addEventListener('click', () => void manage(action));
      controls.append(button);
      return button;
    });
    list.firstElementChild.append(controls);
    const picker = doc.createElement('details'), summary = doc.createElement('summary');
    const options = doc.createElement('fieldset'), register = doc.createElement('button');
    picker.className = 'ai-tab-register';
    register.type = 'button';
    register.textContent = 'Register selected';
    register.addEventListener('click', () => {
      const ids = [...options.querySelectorAll('input[data-tab-id]:checked')].map(input => Number(input.dataset.tabId));
      if (ids.length) void manage('register', ids);
    });
    options.addEventListener('change', event => {
      const all = options.querySelector('[data-select-all]');
      const items = [...options.querySelectorAll('[data-tab-id]')];
      if (event.target === all) for (const item of items) item.checked = all.checked;
      updateSelection(options, register);
    });
    picker.append(summary, options, register);
    host.replaceChildren(list, picker, feedback);
    return { list, values, buttons, feedback, picker, summary, options, register, optionsKey: null, optionsProvider: null };
  });

  let closed = false, pending, provider = 'chatgpt', managing = false, counts = null, error = '', revision = 0;
  const providerName = () => provider === 'deepseek' ? 'DeepSeek' : 'ChatGPT';
  function updateSelection(options, register) {
    const items = [...options.querySelectorAll('[data-tab-id]')];
    const all = options.querySelector('[data-select-all]');
    const checked = items.filter(item => item.checked).length;
    all.disabled = !items.length;
    all.checked = !!items.length && checked === items.length;
    all.indeterminate = checked > 0 && checked < items.length;
    register.disabled = managing || checked === 0;
  }
  function render(counts) {
    if (closed) return;
    const tabs = counts?.registerableTabs || [];
    const optionsKey = JSON.stringify([provider, tabs]);
    for (const display of displays) {
      const { list, values, buttons: [remove, add], feedback, picker, summary, options, register } = display;
      list.title = `Registered ${providerName()} tabs`;
      remove.setAttribute('aria-label', `Close an idle ${providerName()} tab`);
      add.setAttribute('aria-label', `Open a registered ${providerName()} tab`);
      remove.title = remove.getAttribute('aria-label');
      add.title = add.getAttribute('aria-label');
      remove.disabled = managing || !counts?.idle;
      add.disabled = managing;
      summary.textContent = tabs.length ? 'Register open tabs…' : `No unregistered ${providerName()} tabs`;
      options.disabled = managing;
      if (display.optionsKey !== optionsKey) {
        const selected = new Set(display.optionsProvider === provider
          ? [...options.querySelectorAll('[data-tab-id]:checked')].map(input => input.dataset.tabId) : []);
        display.optionsKey = optionsKey;
        display.optionsProvider = provider;
        const row = (title, id) => {
          const label = doc.createElement('label'), input = doc.createElement('input');
          input.type = 'checkbox';
          if (id === undefined) input.dataset.selectAll = '';
          else { input.dataset.tabId = String(id); input.checked = selected.has(String(id)); }
          label.append(input, title);
          return label;
        };
        options.replaceChildren(row('Select all'), ...tabs.map(tab => row(tab.title, tab.id)));
        if (!tabs.length) picker.open = false;
      }
      updateSelection(options, register);
      feedback.textContent = error;
      feedback.hidden = !error;
      for (const [key, value] of Object.entries(values)) {
        const text = counts ? String(counts[key]) : '—';
        if (value.textContent !== text) value.textContent = text;
      }
    }
  }

  async function read() {
    const current = revision;
    try {
      const reply = await withRequestDeadline(browser.runtime.sendMessage({ type: 'generation.tab-counts', provider }));
      if (current !== revision) return;
      const value = reply?.value;
      counts = reply?.ok && Object.keys(labels).every(key => Number.isSafeInteger(value?.[key]) && value[key] >= 0) ? value : null;
    } catch { if (current === revision) counts = null; }
    if (current === revision) render(counts);
  }
  async function manage(action, tabIds = [undefined]) {
    if (closed || managing) return;
    managing = true;
    error = '';
    render(counts);
    const current = revision;
    try {
      const selectedProvider = provider;
      for (const tabId of tabIds) {
        const reply = await withRequestDeadline(browser.runtime.sendMessage({ type: 'generation.manage-tabs', provider: selectedProvider, action, ...(tabId == null ? {} : { tabId }) }));
        if (!reply?.ok && current === revision) error = reply?.error || 'Could not update the AI tabs.';
      }
    } catch (reason) { if (current === revision) error = reason.message; }
    finally {
      managing = false;
      await pending;
      render(counts);
      void refresh();
    }
  }
  function setProvider(value) {
    const next = normalizeProvider(value);
    if (closed || next === provider) return;
    provider = next;
    revision++;
    counts = null;
    error = '';
    render(null);
    if (pending) void pending.then(refresh); else void refresh();
  }

  function refresh() {
    if (closed || doc.hidden || view.frameElement?.closest('[hidden]') ||
        !hosts.some(host => host.isConnected && !host.closest('[hidden], dialog:not([open])'))) return;
    pending ??= read().finally(() => { pending = null; });
    return pending;
  }

  const timer = view.setInterval(refresh, pollMs);
  const changed = (changes, area) => {
    if (area === 'local' && changes[PROVIDER_KEY]) setProvider(changes[PROVIDER_KEY].newValue);
  };
  browser.storage?.onChanged?.addListener(changed);
  const initial = revision;
  void browser.storage?.local?.get(PROVIDER_KEY).then(saved => {
    if (initial === revision) setProvider(saved[PROVIDER_KEY]);
  }).catch(() => {});
  doc.addEventListener('visibilitychange', refresh);
  view.addEventListener('pagehide', close, { once: true });
  render(null);
  void refresh();

  function close() {
    closed = true;
    view.clearInterval(timer);
    doc.removeEventListener('visibilitychange', refresh);
    browser.storage?.onChanged?.removeListener(changed);
    view.removeEventListener('pagehide', close);
  }

  return { refresh, setProvider, close };
}
