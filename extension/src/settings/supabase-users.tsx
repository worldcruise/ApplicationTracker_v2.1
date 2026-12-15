import { useCallback, useEffect, useRef, useState } from 'react';
import { accountActions } from '../services/supabase/user-management.js';
import { candidateRequest } from './candidate-client';

type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
type User = {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  status: AccountStatus;
  reviewedAt: string | null;
};
type UsersResult = { users: User[]; viewerId: string };
type AuditEntry = {
  id: string;
  actor_user_id: string;
  action: string;
  previous_role: string;
  new_role: string;
  previous_status: AccountStatus;
  new_status: AccountStatus;
  created_at: string;
};
type AuditPage = { entries: AuditEntry[]; next: string | null };

const statusLabels = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', suspended: 'Suspended' };
const actionLabels = { approve: 'Approve', reject: 'Reject', suspend: 'Suspend', reactivate: 'Reactivate' };
const auditLabels = new Map([
  ['approve', 'Approved'], ['reject', 'Rejected'], ['suspend', 'Suspended'], ['reactivate', 'Reactivated'],
  ['promote', 'Promoted'], ['demote', 'Demoted'],
]);
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function accountLabel(user: User) { return user.email || user.name || user.id; }
function roleLabel(role: string) { return role === 'admin' ? 'Administrator' : 'User'; }
function reviewTime(value: string | null) {
  const time = value ? new Date(value) : null;
  return time && Number.isFinite(time.getTime()) ? timestamp.format(time) : '—';
}

function UserAuditDialog({ user, users, onClose, onAccessDenied }: {
  user: User; users: User[]; onClose: () => void; onAccessDenied: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [audit, setAudit] = useState<AuditPage>({ entries: [], next: null });
  const [before, setBefore] = useState<string | undefined>();
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    candidateRequest<AuditPage>('SUPABASE_USER_AUDIT', { userId: user.id, before }).then(page => {
      if (active) setAudit(current => before ? { entries: [...current.entries, ...page.entries], next: page.next } : page);
    }).catch(error => {
      if (!active) return;
      if (error.code === 'ADMIN_REQUIRED') onAccessDenied();
      else setError(error.message);
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [user.id, before, retry, onAccessDenied]);

  const namesById = new Map(users.map(account => [account.id, accountLabel(account)]));
  return <dialog ref={dialog} className="user-audit-dialog" aria-labelledby="user-audit-title" onClose={onClose}>
    <header className="settings-pane-heading">
      <div><h2 id="user-audit-title">Audit history</h2><p>{accountLabel(user)}</p></div>
      <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>Close</button>
    </header>
    {audit.entries.length > 0 && <ol className="user-audit-entries">
      {audit.entries.map(entry => <li key={entry.id}>
        <div><strong>{auditLabels.get(entry.action) ?? entry.action}</strong> <time dateTime={entry.created_at}>{reviewTime(entry.created_at)}</time></div>
        <p>{entry.previous_status === entry.new_status
          ? <>{roleLabel(entry.previous_role)} → {roleLabel(entry.new_role)}</>
          : <>{statusLabels[entry.previous_status]} → {statusLabels[entry.new_status]}</>}</p>
        <p>Reviewed by {namesById.get(entry.actor_user_id) ?? entry.actor_user_id}</p>
      </li>)}
    </ol>}
    {busy && <p role="status">Loading audit history…</p>}
    {error && <div role="alert" className="prompt-message prompt-message-error">
      <p>{error}</p><button type="button" className="button button-secondary" onClick={() => setRetry(attempt => attempt + 1)}>Try again</button>
    </div>}
    {!busy && !error && audit.entries.length === 0 && <p>There are no recorded account changes.</p>}
    {!busy && !error && audit.next && <button type="button" className="button button-secondary" onClick={() => setBefore(audit.next ?? undefined)}>Load more history</button>}
  </dialog>;
}

export function SupabaseUsers({ onAccessDenied }: { onAccessDenied?: () => void }) {
  const [roster, setRoster] = useState<UsersResult | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reviewing, setReviewing] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [auditUser, setAuditUser] = useState<User | null>(null);

  const clearAdminView = useCallback(() => {
    setRoster(null);
    setAuditUser(null);
    onAccessDenied?.();
    setError('Sign in to Supabase with an approved administrator account.');
  }, [onAccessDenied]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setMessage('');
    candidateRequest<UsersResult>('SUPABASE_USERS_LIST').then(result => {
      if (active) setRoster(result);
    }).catch(error => {
      if (!active) return;
      if (error.code === 'ADMIN_REQUIRED') clearAdminView();
      else setError(error.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [refresh, clearAdminView]);

  async function review(user: User, action: keyof typeof actionLabels) {
    setReviewing(user.id);
    setMessage('');
    setError('');
    try {
      const updated = await candidateRequest<Pick<User, 'id' | 'role' | 'status' | 'reviewedAt'>>('SUPABASE_USER_REVIEW', { userId: user.id, action });
      setRoster(current => current && { ...current, users: current.users.map(account => account.id === updated.id ? { ...account, ...updated } : account) });
      setMessage(`${accountLabel(user)} is now ${updated.status}.`);
    } catch (error) {
      if (error.code === 'ADMIN_REQUIRED') clearAdminView();
      else setError(error.message);
    } finally {
      setReviewing('');
    }
  }

  const query = search.trim().toLowerCase();
  const users = roster?.users ?? [];
  const filtered = users.filter(user => (status === 'all' || status === user.status) &&
    (!query || [user.email, user.name, user.id].some(value => value.toLowerCase().includes(query))));
  return <section className="prompt-settings supabase-users" aria-labelledby="supabase-users-title" aria-busy={loading}>
    <header className="settings-pane-heading">
      <h2 id="supabase-users-title">Users</h2>
      {(roster || error) && <button type="button" className="button button-secondary" disabled={loading || Boolean(reviewing)} onClick={() => setRefresh(current => current + 1)}>Refresh</button>}
    </header>
    {error && <p role="alert" className="prompt-message prompt-message-error">{error}</p>}
    {message && <p role="status" className="prompt-message prompt-message-success">{message}</p>}
    {loading && !roster && <p role="status">Loading users…</p>}
    {!loading && !roster && <a className="button button-secondary" href="#/settings/supabase">Open Supabase account</a>}
    {roster && <>
      <div className="supabase-users-filters">
        <label>Search users<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Email or name" /></label>
        <label>Status<select value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">All statuses</option>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      {filtered.length === 0 ? <p role="status">{users.length ? 'No users match this search and status.' : 'There are no user accounts.'}</p> :
        <div className="supabase-users-table-scroll"><table className="supabase-users-table">
          <thead><tr><th scope="col">Account</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last reviewed</th><th scope="col">Actions</th></tr></thead>
          <tbody>{filtered.map(user => <tr key={user.id}>
            <th scope="row"><span>{accountLabel(user)}</span>{user.email && user.name && <small>{user.name}</small>}</th>
            <td>{roleLabel(user.role)}</td>
            <td><span className="supabase-account-status" data-status={user.status}>{statusLabels[user.status]}</span></td>
            <td>{reviewTime(user.reviewedAt)}</td>
            <td><div className="supabase-user-actions">
              {user.id !== roster.viewerId && accountActions[user.status].map(action =>
                <button key={action} type="button" className={`button ${action === 'approve' ? 'button-primary' : 'button-secondary'}`}
                  aria-label={`${actionLabels[action]} ${accountLabel(user)}`} disabled={loading || Boolean(reviewing)}
                  onClick={() => void review(user, action)}>{actionLabels[action]}</button>)}
              <button type="button" className="button button-secondary" aria-label={`Audit history for ${accountLabel(user)}`} onClick={() => setAuditUser(user)}>History</button>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
    </>}
    {auditUser && <UserAuditDialog key={auditUser.id} user={auditUser} users={users} onClose={() => setAuditUser(null)} onAccessDenied={clearAdminView} />}
  </section>;
}
