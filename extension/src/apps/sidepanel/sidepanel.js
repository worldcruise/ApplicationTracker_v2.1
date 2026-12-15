import {React,createRoot} from '#runtime/vendor/react.js';
import {createSupabaseAccountGate} from '#runtime/studio/prompt-settings.js';
import {mountDockDashboard} from '../navigation/dock-dashboard-view.js';
import {createNativePanelClient} from '../../platform/chrome/native-panel-client.js';
import {mountNativePanelHeader} from '../navigation/native-panel-header.js';

const AccountGate = createSupabaseAccountGate(React);

function mountPanel(host) {
  let active = true;
  let closePanel;
  const loading = document.createElement('p');
  loading.setAttribute('role', 'status');
  loading.textContent = 'Loading Application Tracker…';
  host.append(loading);

  function report(error) {
    if (!active) return;
    loading.remove();
    let node = host.querySelector('[data-panel-error]');
    if (!node) {
      node = document.createElement('p');
      node.dataset.panelError = '';
      node.setAttribute('role', 'alert');
      host.prepend(node);
    }
    node.textContent = error.message;
  }

  async function start() {
    const client = await createNativePanelClient();
    if (!active) return;
    const pending = await client.takeView();
    if (!active) return;
    loading.remove();
    const dock = mountDockDashboard(host, { browser: client.browser, initialView: pending.view || undefined });
    const header = mountNativePanelHeader(dock.root, { browser: client.browser });
    async function showPending() {
      const { view } = await client.takeView();
      if (active && view === 'apply') await dock.showApply();
    }
    const show = (message, sender) => {
      if (sender.id === chrome.runtime.id && message?.type === 'native-panel:show' && message.windowId === client.context.windowId) {
        void showPending().catch(report);
      }
    };
    chrome.runtime.onMessage.addListener(show);
    closePanel = () => {
      chrome.runtime.onMessage.removeListener(show);
      header.close();
      dock.close();
    };
    await dock.ready;
    if (active) document.documentElement.dataset.panelReady = 'true';
  }

  void start().catch(report);
  return () => {
    active = false;
    delete document.documentElement.dataset.panelReady;
    closePanel?.();
  };
}

function NativePanelContent() {
  const host = React.useRef(null);
  React.useEffect(() => mountPanel(host.current), []);
  return React.createElement('div', { ref: host, className: 'native-panel-content' });
}

const root = createRoot(document.getElementById('native-panel-root'));
root.render(React.createElement(AccountGate, { compact: true }, () => React.createElement(NativePanelContent)));
window.addEventListener('pagehide', () => root.unmount(), { once: true });
