import {React,createRoot} from '#runtime/vendor/react.js';
import {createSupabaseAccountGate} from '#runtime/studio/prompt-settings.js';
import {mountDockDashboard} from '../navigation/dock-dashboard-view.js';
import {createNativePanelClient} from '../../platform/chrome/native-panel-client.js';
import {mountNativePanelHeader} from '../navigation/native-panel-header.js';
import {isPanelRoute,navigatePanel} from '../navigation/dock.js';
import {PanelSettings} from '#runtime/studio/panel-settings.js';

const AccountGate = createSupabaseAccountGate(React);

function mountPanel(host, setSettings) {
  let active = true;
  let closePanel;
  const panelWindow = host.ownerDocument.defaultView;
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
    loading.remove();
    const dock = mountDockDashboard(host, { browser: client.browser });
    const header = mountNativePanelHeader(dock.root, { browser: client.browser });
    const route = async () => {
      const path = panelWindow.location.hash.slice(1);
      if (path.startsWith('/settings') && isPanelRoute(path)) {
        setSettings(path);
        return;
      }
      setSettings(null);
      switch (path) {
        case '/': return dock.showApplications();
        case '/?tab=queue': return dock.showApplications('queue');
        case '/meetings': return dock.showMeetings();
        case '/apply': return dock.showApply();
        default: return dock.showDashboard();
      }
    };
    const onRoute = () => { void route().catch(report); };
    async function showPending() {
      const { view } = await client.takeView();
      if (!active || !view) return false;
      navigatePanel(view === 'apply' ? '/apply' : view, panelWindow);
      return true;
    }
    const show = (message, sender) => {
      if (sender.id === chrome.runtime.id && message?.type === 'native-panel:show' && message.windowId === client.context.windowId) {
        void showPending().catch(report);
      }
    };
    panelWindow.addEventListener('hashchange', onRoute);
    chrome.runtime.onMessage.addListener(show);
    closePanel = () => {
      panelWindow.removeEventListener('hashchange', onRoute);
      chrome.runtime.onMessage.removeListener(show);
      header.close();
      dock.close();
    };
    if (!(await showPending()) && active && panelWindow.location.hash) await route();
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

function NativePanelContent({account}) {
  const host = React.useRef(null);
  const [settings, setSettings] = React.useState(null);
  React.useEffect(() => mountPanel(host.current, setSettings), []);
  return React.createElement(React.Fragment, null,
    React.createElement('div', { ref: host, className: 'native-panel-content', hidden: Boolean(settings) }),
    settings && React.createElement(PanelSettings, { path: settings, account }));
}

const root = createRoot(document.getElementById('native-panel-root'));
root.render(React.createElement(AccountGate, { compact: true }, account => React.createElement(NativePanelContent, {account})));
window.addEventListener('pagehide', () => root.unmount(), { once: true });
