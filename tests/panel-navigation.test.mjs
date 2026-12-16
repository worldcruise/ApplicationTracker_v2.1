import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { openDashboard } from '#runtime/studio/dock.js';
import { createNavigationFlushHook, NAVIGATION_FLUSH } from '#runtime/studio/navigation-flush.js';

function global(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });
  t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
}
const getURL = path => `chrome-extension://navigation-test/${path}`;

test('tracker links change the route within the native side panel', async t => {
  const location = { href: getURL('sidepanel.html'), hash: '' };
  const panelWindow = new EventTarget();
  Object.assign(panelWindow, { location, Event });
  global(t, 'window', panelWindow);
  await openDashboard('/settings/profile', { runtime: { getURL } });
  assert.equal(location.hash, '#/settings/profile');
  const repeated = new Promise(resolve => panelWindow.addEventListener('hashchange', resolve, { once: true }));
  await openDashboard('/settings/profile', { runtime: { getURL } });
  await repeated;
});

test('tracker links in Resume Studio open the native view and keep the editor open', async t => {
  const messages = [];
  const location = { href: `${getURL('preview.html')}?owner=route` };
  global(t, 'window', { location });
  let fail = false;
  const browser = { runtime: { getURL, sendMessage: async message => {
    messages.push(message);
    return fail ? { ok: false, error: { message: 'The side panel could not open.' } } : { ok: true };
  } } };
  await openDashboard('/meetings', browser);
  assert.deepEqual(messages, [{ type: 'native-panel:navigate', view: '/meetings' }]);
  fail = true;
  await assert.rejects(openDashboard('/settings', browser), /side panel could not open/);
  assert.equal(location.href, `${getURL('preview.html')}?owner=route`);
});

test('navigation flush only accepts the owning preview or extension worker and reports save failures', async t => {
  let listener, cleanup, count = 0, failure = false;
  global(t, 'chrome', {
    runtime: { id: 'navigation-test', getURL, onMessage: { addListener: fn => { listener = fn; }, removeListener: fn => { assert.equal(fn, listener); listener = null; } } },
    tabs: { getCurrent: async () => ({ id: 100 }) },
  });
  const useFlush = createNavigationFlushHook({ useRef: value => ({ current: value }), useEffect: effect => { cleanup = effect(); } });
  useFlush(async () => { if (failure) throw Error('Save failed.'); count++; });
  await setImmediate();
  const message = { target: NAVIGATION_FLUSH, previewTabId: 100 };
  const sender = { id: 'navigation-test', url: `${getURL('preview.html')}?owner=route`, tab: { id: 100 } };
  let result;
  assert.equal(listener(message, sender, value => { result = value; }), true);
  await setImmediate(); assert.deepEqual(result, { ok: true }); assert.equal(count, 1);
  for (const invalid of [{ ...sender, id: 'another-extension' }, { ...sender, url: 'https://example.test' }, { ...sender, tab: { id: 200 } }]) assert.equal(listener(message, invalid, () => {}), false);
  assert.equal(listener({ ...message, previewTabId: 200 }, { id: 'navigation-test' }, () => {}), false);
  failure = true;
  assert.equal(listener(message, { id: 'navigation-test', url: getURL('service-worker.js') }, value => { result = value; }), true);
  await setImmediate(); assert.deepEqual(result, { ok: false, error: 'Save failed.' });
  cleanup(); assert.equal(listener, null);
});
