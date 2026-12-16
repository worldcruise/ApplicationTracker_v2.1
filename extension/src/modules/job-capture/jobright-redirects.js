import { applicationTarget, excludedPlatform, isEmployerTarget } from './jobright-job.js';

function explicitRedirect(url) {
  for (const [name, value] of url.searchParams) {
    if (/^(?:url|redirect(?:_|-)?(?:url|uri|to)?|destination|target|to)$/i.test(name) && /^https?:\/\//i.test(value)) {
      const target = applicationTarget(value);
      if (target) return target;
    }
  }
  return null;
}

function redirectPlatform(url) {
  for (let steps = 0; url && steps < 8; steps++) {
    const platform = excludedPlatform(url);
    if (platform) return platform;
    url = explicitRedirect(url);
  }
  return '';
}

function refreshTarget(content) {
  const match = /^\s*\d+(?:\.\d+)?\s*;\s*url\s*=\s*(.+?)\s*$/i.exec(content || '');
  return match?.[1].replace(/^(?:"(.*)"|'(.*)')$/, '$1$2') || '';
}

async function readPageRedirect(response, document) {
  const header = refreshTarget(response.headers.get('refresh'));
  if (header || !response.body || !/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') || '')) return header;
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let html = '', bytes = 0;
  try {
    while (bytes < 65536) {
      const { value, done } = await reader.read();
      if (done) break;
      html += decoder.decode(value.subarray(0, 65536 - bytes), { stream: true });
      bytes += value.length;
      if (/<\/head\s*>/i.test(html)) break;
    }
    // A detached template keeps remote HTML inert while reading its redirect marker.
    const template = document.createElement('template');
    template.innerHTML = html;
    for (const meta of template.content.querySelectorAll('meta[http-equiv="refresh" i]')) {
      const target = refreshTarget(meta.getAttribute('content'));
      if (target) return target;
    }
    for (const script of template.content.querySelectorAll('script:not([src]):not([type])')) {
      const redirect = /^\s*(?:window\.|document\.)?location(?:\.href)?\s*=\s*(["'])([^"']+)\1\s*;?\s*$/i.exec(script.textContent) ||
        /^\s*(?:window\.|document\.)?location\.(?:replace|assign)\(\s*(["'])([^"']+)\1\s*\)\s*;?\s*$/i.exec(script.textContent);
      if (redirect) return redirect[2];
    }
    return '';
  } finally { void reader.cancel().catch(() => {}); }
}

const withoutFragment = value => value.split('#')[0];

export async function resolveJobrightApplication(value, { browser, signal, document, fetchPage = fetch }) {
  let target = applicationTarget(value);
  if (!target) throw Error('The original application URL is missing or invalid.');
  const controller = new AbortController();
  const requestSignal = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(12000)]);
  const origin = browser.runtime.getURL('').replace(/\/$/, '');
  const requests = new Set(), visited = new Set();
  const webRequest = browser.webRequest;
  const filter = { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest'] };
  let blocked = '';
  let invalidRedirect = false;
  const beforeRequest = event => {
    if (event.initiator === origin && event.method === 'GET' && withoutFragment(event.url) === withoutFragment(target.href)) requests.add(event.requestId);
  };
  const beforeRedirect = event => {
    if (!requests.has(event.requestId)) return;
    const next = applicationTarget(event.redirectUrl);
    blocked ||= next ? redirectPlatform(next) : '';
    invalidRedirect ||= !next;
    if (blocked || invalidRedirect) controller.abort();
  };
  try {
    webRequest.onBeforeRequest.addListener(beforeRequest, filter);
    webRequest.onBeforeRedirect.addListener(beforeRedirect, filter);
    for (let hop = 0; hop < 8; hop++) {
      signal.throwIfAborted();
      const excluded = redirectPlatform(target);
      if (excluded) return { platform: excluded };
      if (visited.has(target.href)) throw Error('The application URL has a redirect loop.');
      visited.add(target.href);
      requests.clear();
      const response = await fetchPage(target.href, { signal: requestSignal, credentials: 'omit',
        cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'follow' });
      const final = applicationTarget(response.url);
      try {
        if (!final) throw Error('The application server did not identify its destination.');
        const platform = redirectPlatform(final);
        if (blocked || platform) return { platform: blocked || platform };
        if (!response.ok) throw Error(`The application URL returned HTTP ${response.status}.`);
        const refresh = await readPageRedirect(response, document);
        if (!refresh) {
          if (!isEmployerTarget(final)) throw Error('Jobright did not expose an external employer URL.');
          if (!final.hash && withoutFragment(final.href) === withoutFragment(target.href)) final.hash = target.hash;
          return { url: final.href };
        }
        target = applicationTarget(refresh, final);
        if (!target) throw Error('The application page returned an invalid redirect.');
      } finally {
        if (response.body && !response.body.locked) void response.body.cancel().catch(() => {});
      }
    }
    throw Error('The application URL exceeded the redirect limit.');
  } catch (error) {
    if (blocked) return { platform: blocked };
    if (invalidRedirect) throw Error('The application URL redirects to an invalid destination.');
    signal.throwIfAborted();
    if (requestSignal.aborted || error instanceof TypeError) throw Error('The application URL could not be verified.');
    throw error;
  } finally {
    webRequest.onBeforeRequest.removeListener(beforeRequest);
    webRequest.onBeforeRedirect.removeListener(beforeRedirect);
  }
}
