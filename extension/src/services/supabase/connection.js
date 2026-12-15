import { createClient } from '@supabase/supabase-js';
import { isNativeDockSender, isWorkspaceRecordsSender } from '../../platform/chrome/reference-dashboard-access.js';
import { createStudioStorage } from '../../platform/chrome/storage.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { listUsers, readUserAudit, reviewUser, UserManagementError } from './user-management.js';
import { readTrackerRecords } from './tracker-records.js';

const authKey = 'supabase-auth:v1';
const heartbeatAlarm = 'application-tracker:supabase-heartbeat';
const adminOperations = new Map([
  ['SUPABASE_USERS_LIST', listUsers],
  ['SUPABASE_USER_REVIEW', reviewUser],
  ['SUPABASE_USER_AUDIT', readUserAudit],
]);
const accountOperations = new Set(['SUPABASE_STATUS', 'SUPABASE_SIGN_IN', 'SUPABASE_SIGN_OUT']);
const operations = new Set([...accountOperations, ...adminOperations.keys()]);
const accessMessages = {
  pending: 'Your account is waiting for administrator approval.',
  rejected: 'Your account access was declined. Contact an administrator to review it.',
  suspended: 'Your account is suspended. Contact an administrator to restore access.',
  already_in_use: 'This account has an active session elsewhere. Sign out there or wait for that session to expire.',
};

export function configureSupabaseConnection(browser, {
  storage = createStudioStorage({ databaseName: 'application-tracker-supabase-v1', BroadcastChannel: null }),
  fetch = globalThis.fetch,
} = {}) {
  const authStorage = {
    async getItem(key) { return (await storage.get(key))[key] ?? null; },
    async setItem(key, value) { await storage.set({ [key]: value }); },
    async removeItem(key) { await storage.remove(key); },
  };
  let client;
  let pending = Promise.resolve();
  let trackerSnapshot;

  function getClient() {
    return client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: true,
        storage: authStorage,
        storageKey: authKey,
      },
      global: {
        fetch(input, init) {
          const timeout = AbortSignal.timeout(10000);
          const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
          return fetch(input, { ...init, signal, redirect: 'error' });
        },
      },
    });
  }

  function serialize(task) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }

  async function verifyAccess(session) {
    const email = session.user.email;
    const supabase = getClient();
    const { data: lease, error: leaseError } = await supabase.rpc('acquire_account_session');
    if (leaseError) {
      return { status: 'unavailable', email, message: 'Supabase could not open an account session. Check the connection and try again.' };
    }
    if (lease?.acquired !== true) {
      await browser.alarms.clear(heartbeatAlarm);
      const message = Object.hasOwn(accessMessages, lease?.reason)
        ? accessMessages[lease.reason] : 'Contact an administrator to review your account access.';
      return { status: 'unavailable', email, reason: lease?.reason, message };
    }

    const { data: access, error } = await supabase.from('account_access')
      .select('role,status').eq('user_id', session.user.id).maybeSingle();
    if (error || access?.status !== 'approved') {
      return { status: 'unavailable', email, message: 'Supabase could not read your approved account record. Check the connection and try again.' };
    }
    if (!await browser.alarms.get(heartbeatAlarm)) {
      await browser.alarms.create(heartbeatAlarm, { periodInMinutes: 4 });
    }
    return { status: 'connected', email, role: access.role, userId: session.user.id };
  }

  async function checkConnection({ heartbeat = false } = {}) {
    if (!await authStorage.getItem(authKey)) {
      trackerSnapshot = undefined;
      await browser.alarms.clear(heartbeatAlarm);
      return { status: 'signed-out' };
    }
    const supabase = getClient();
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error && await authStorage.getItem(authKey)) {
      trackerSnapshot = undefined;
      return { status: 'unavailable', message: 'Supabase could not refresh your sign-in. Check the connection and try again.' };
    }
    if (!session) {
      trackerSnapshot = undefined;
      await browser.alarms.clear(heartbeatAlarm);
      return { status: 'signed-out', message: 'Your Supabase sign-in expired. Sign in again to reconnect.' };
    }
    if (heartbeat) {
      const { data, error } = await supabase.rpc('heartbeat_account_session');
      if (error || data === true) return;
    }
    const connection = await verifyAccess(session);
    if (connection.status !== 'connected') trackerSnapshot = undefined;
    return connection;
  }

  async function signIn({ email, password }) {
    trackerSnapshot = undefined;
    if (await authStorage.getItem(authKey)) return checkConnection();
    if (typeof email !== 'string' || !email.trim() || email.length > 320 ||
        typeof password !== 'string' || !password || password.length > 1024) {
      return { status: 'signed-out', message: 'Enter your Supabase email and password.' };
    }
    const { data, error } = await getClient().auth.signInWithPassword({ email: email.trim(), password });
    if (data.session) return verifyAccess(data.session);

    let message = 'Supabase could not sign you in. Check the connection and try again.';
    if (error?.code === 'invalid_credentials') message = 'The email or password is incorrect.';
    if (error?.code === 'email_not_confirmed') message = 'Confirm your email before signing in.';
    if (error?.status === 429) message = 'Too many sign-in attempts. Wait a moment and try again.';
    return { status: 'signed-out', message };
  }

  async function signOut() {
    trackerSnapshot = undefined;
    let message;
    if (await authStorage.getItem(authKey)) {
      const supabase = getClient();
      try {
        const { error: releaseError } = await supabase.rpc('release_account_session');
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
        if (releaseError || signOutError) {
          message = 'Signed out on this browser. Any remaining account session will expire automatically.';
        }
      } finally {
        await authStorage.removeItem(authKey);
        await browser.alarms.clear(heartbeatAlarm);
      }
    }
    return { status: 'signed-out', message };
  }

  function readCloudRecords({ refresh = false } = {}) {
    return serialize(async () => {
      if (!refresh && trackerSnapshot?.expiresAt > Date.now()) return trackerSnapshot.records;
      trackerSnapshot = undefined;
      const connection = await checkConnection();
      if (connection.status === 'signed-out') return null;
      if (connection.status !== 'connected') throw Error(connection.message);
      const records = await readTrackerRecords(getClient(), connection.userId);
      trackerSnapshot = { records, expiresAt: Date.now() + 3000 };
      return records;
    });
  }

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (!operations.has(message?.operation) ||
        !(isWorkspaceRecordsSender(sender, browser) || accountOperations.has(message.operation) && isNativeDockSender(sender, browser)) || message.version !== 1 ||
        typeof message.requestId !== 'string' || !message.requestId || message.requestId.length > 128 ||
        !message.payload || typeof message.payload !== 'object' || Array.isArray(message.payload)) return false;

    const { operation, requestId, payload } = message;
    serialize(async () => {
      if (operation === 'SUPABASE_SIGN_IN') return signIn(payload);
      if (operation === 'SUPABASE_SIGN_OUT') return signOut();
      const connection = await checkConnection();
      const adminOperation = adminOperations.get(operation);
      if (!adminOperation) return connection;
      if (connection.status === 'unavailable' && !connection.reason) {
        throw new UserManagementError('SUPABASE_CONNECTION_FAILED', connection.message);
      }
      if (connection.status !== 'connected' || connection.role !== 'admin') {
        throw new UserManagementError('ADMIN_REQUIRED', 'Sign in to Supabase with an approved administrator account.');
      }
      return adminOperation({ client: getClient(), payload, viewer: connection });
    }).then(
      result => {
        respond({ version: 1, requestId, ok: true, result });
        if (operation === 'SUPABASE_SIGN_OUT' || operation === 'SUPABASE_SIGN_IN' && result.status !== 'signed-out') {
          void browser.runtime.sendMessage?.({ type: 'supabase:session-changed' }).catch(() => {});
        }
      },
      error => respond({ version: 1, requestId, ok: false, error: error instanceof UserManagementError ? {
        code: error.code, message: error.message,
      } : {
        code: 'SUPABASE_CONNECTION_FAILED', message: 'The Supabase connection could not be checked. Try again.',
      } }),
    );
    return true;
  });
  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === heartbeatAlarm) void serialize(() => checkConnection({ heartbeat: true })).catch(() => {});
  });
  browser.runtime.onStartup.addListener(() => { void serialize(() => checkConnection()).catch(() => {}); });
  return { readCloudRecords };
}
