export const PROVIDER_KEY = 'chatProvider';
export const normalizeProvider = value => value === 'deepseek' ? 'deepseek' : 'chatgpt';

export function connectGenerationProvider({ browser = chrome, document: doc = document, onChange = () => {} } = {}) {
  const select = doc.getElementById('dock-chat-provider');
  const status = doc.getElementById('dock-provider-status');
  let provider = 'chatgpt', revision = 0, disposed = false;
  function render(value) {
    if (disposed) return;
    provider = normalizeProvider(value);
    select.value = provider;
    onChange(provider);
  }
  const changed = (changes, area) => {
    if (area === 'local' && changes[PROVIDER_KEY]) {
      revision++;
      render(changes[PROVIDER_KEY].newValue);
    }
  };
  async function choose() {
    select.disabled = true;
    status.textContent = '';
    try {
      const next = normalizeProvider(select.value);
      await browser.storage.local.set({ [PROVIDER_KEY]: next });
      render(next);
    } catch {
      select.value = provider;
      status.textContent = 'Could not save the AI provider.';
    } finally {
      if (!disposed) select.disabled = false;
    }
  }
  browser.storage.onChanged.addListener(changed);
  select.addEventListener('change', choose);
  select.disabled = true;
  const initial = revision;
  const ready = browser.storage.local.get(PROVIDER_KEY).then(saved => {
    if (revision === initial) render(saved[PROVIDER_KEY]);
  }).catch(() => { status.textContent = 'Could not load the AI provider.'; }).finally(() => {
    if (!disposed) select.disabled = false;
  });
  doc.defaultView?.addEventListener('pagehide', () => {
    disposed = true;
    browser.storage.onChanged.removeListener(changed);
    select.removeEventListener('change', choose);
  }, { once: true });
  return { current: () => provider, ready };
}
