export const accountActions = Object.freeze({
  pending: ['approve', 'reject'],
  approved: ['suspend'],
  rejected: ['approve'],
  suspended: ['reactivate'],
});

const allowedActions = new Set(Object.values(accountActions).flat());
const userIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const listPageSize = 200;
const auditPageSize = 25;

export class UserManagementError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function readPages(client, table, columns, key) {
  const rows = [];
  let after;
  while (true) {
    let query = client.from(table).select(columns).order(key).limit(listPageSize);
    if (after !== undefined) query = query.gt(key, after);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      throw new UserManagementError('USER_LIST_FAILED', 'Supabase could not load the users. Try refreshing the list.');
    }
    rows.push(...data);
    if (data.length < listPageSize) return rows;
    after = data.at(-1)[key];
  }
}

export async function listUsers({ client, viewer }) {
  const [accounts, profiles] = await Promise.all([
    readPages(client, 'account_access', 'user_id,role,status,reviewed_at', 'user_id'),
    readPages(client, 'profiles', 'id,email,display_name', 'id'),
  ]);
  const profileById = new Map(profiles.map(profile => [profile.id, profile]));
  const users = accounts.map(account => {
    const profile = profileById.get(account.user_id);
    return {
      id: account.user_id,
      email: profile?.email ?? '',
      name: profile?.display_name ?? '',
      role: account.role,
      status: account.status,
      reviewedAt: account.reviewed_at,
    };
  });
  users.sort((a, b) => a.email.localeCompare(b.email) || a.id.localeCompare(b.id));
  return { users, viewerId: viewer.userId };
}

export async function reviewUser({ client, payload, viewer }) {
  const { userId, action } = payload;
  if (typeof userId !== 'string' || !userIdPattern.test(userId) || userId.toLowerCase() === viewer.userId || !allowedActions.has(action)) {
    throw new UserManagementError('INVALID_ACCOUNT_ACTION', 'Choose an available action for another account.');
  }
  const targetId = userId.toLowerCase();
  const { data, error } = await client.rpc('admin_manage_account', { p_target_user_id: targetId, p_action: action });
  if (error?.code === '42501' || error?.code === '28000') {
    throw new UserManagementError('ADMIN_REQUIRED', 'An approved administrator session is required.');
  }
  if (error?.code === 'P0001') {
    throw new UserManagementError('ACCOUNT_CHANGED', 'The account may have changed. Refresh the user list and try again.');
  }
  const account = data?.[0];
  if (error || account?.user_id !== targetId) {
    throw new UserManagementError('ACCOUNT_REVIEW_FAILED', 'Supabase could not confirm the account update. Refresh the list to check its status.');
  }
  return { id: account.user_id, role: account.role, status: account.status, reviewedAt: account.reviewed_at };
}

export async function readUserAudit({ client, payload: { userId, before } }) {
  if (typeof userId !== 'string' || !userIdPattern.test(userId) ||
      (before !== undefined && (typeof before !== 'string' || !/^\d{1,19}$/.test(before)))) {
    throw new UserManagementError('INVALID_AUDIT_REQUEST', 'Select an account to view its history.');
  }
  let query = client.from('account_access_audit')
    .select('id::text,actor_user_id,action,previous_role,new_role,previous_status,new_status,created_at')
    .eq('target_user_id', userId).order('id', { ascending: false }).limit(auditPageSize + 1);
  if (before !== undefined) query = query.lt('id', before);
  const { data, error } = await query;
  if (error || !Array.isArray(data)) {
    throw new UserManagementError('USER_AUDIT_FAILED', 'Supabase could not load the audit history. Try again.');
  }
  const entries = data.slice(0, auditPageSize);
  return { entries, next: data.length > auditPageSize ? entries.at(-1).id : null };
}
