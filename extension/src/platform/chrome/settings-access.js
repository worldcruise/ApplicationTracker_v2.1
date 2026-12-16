export const PROMPT_SETTINGS_OPERATIONS = new Set(['PROMPT_SETTINGS', 'PROMPT_SAVE', 'PROMPT_SELECT', 'CANDIDATE_GET', 'CANDIDATE_SAVE']);

export function isNativeDockSender(sender, browser = globalThis.chrome) {
  try {
    const url = new URL(sender.url), base = new URL(browser.runtime.getURL('sidepanel.html'));
    return sender.id === browser.runtime.id && !sender.tab && (sender.frameId ?? 0) === 0 &&
      url.protocol === base.protocol && url.host === base.host && url.pathname === base.pathname;
  } catch { return false; }
}
