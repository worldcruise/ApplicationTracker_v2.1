import { APP_NAME } from './branding.js';
import { profileSections } from '../../modules/candidate-profile/profile-sections.js';

const panelRoutes = new Set([
  '/', '/?tab=queue', '/dashboard', '/meetings', '/apply',
  '/settings', '/settings/profile', '/settings/profile/new', '/settings/prompts',
  ...Array.from(profileSections.keys(), section => `/settings/profile/${section}`),
  '/settings/other', '/settings/ai', '/settings/ai/resume-generation', '/settings/ai/autofill',
  '/settings/ai/candidate', '/settings/ai/prompt', '/settings/keywords',
  '/settings/keyboard', '/settings/supabase', '/settings/users',
]);
export const isPanelRoute = route => panelRoutes.has(route);

export function navigatePanel(route, panelWindow = globalThis.window) {
  const hash = '#' + route;
  if (panelWindow.location.hash !== hash) panelWindow.location.hash = hash;
  else panelWindow.dispatchEvent(new panelWindow.Event('hashchange'));
}

export function openStudioDock(windowId, browser = globalThis.chrome) {
  return openStudioPreview(windowId, browser);
}

export async function openDashboard(route = '/', browser = globalThis.chrome) {
  if (!isPanelRoute(route)) {
    throw new Error(`Unknown ${APP_NAME} page.`);
  }
  const current = globalThis.window?.location.href.split(/[?#]/)[0];
  if (current === browser.runtime.getURL('sidepanel.html')) {
    navigatePanel(route);
    return;
  }
  const reply = await browser.runtime.sendMessage({ type: 'native-panel:navigate', view: route });
  if (!reply?.ok) throw new Error(reply?.error?.message || 'Open Application Tracker from Chrome’s toolbar.');
}

export async function openStudioPreview(windowId, browser = globalThis.chrome) {
  if (!Number.isSafeInteger(windowId) || windowId < 0) throw new Error('The current browser window is not ready. Please try again.');
  const reply = await browser.runtime.sendMessage({
    version: 1, operation: 'OPEN_STUDIO_PREVIEW', requestId: crypto.randomUUID(),
    payload: { windowId },
  });
  if (!reply?.ok) throw new Error(reply?.error?.message || 'Resume Studio could not open. Please try again.');
  return reply.result;
}

