import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateRequest } from './candidate-client';

type Connection = {
  status: 'signed-out' | 'connected' | 'unavailable';
  email?: string;
  role?: 'admin' | 'user';
  reason?: string;
  message?: string;
};

const accessLabels = new Map([
  ['pending', 'Pending approval'],
  ['rejected', 'Access declined'],
  ['suspended', 'Account suspended'],
  ['already_in_use', 'Session active elsewhere'],
]);

function useSupabaseAccount() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);

  const request = useCallback(async (operation: string, payload = {}, { background = false } = {}) => {
    const current = ++revision.current;
    if (!background) setBusy(true);
    setError('');
    try {
      const result = await candidateRequest<Connection>(operation, payload);
      if (current === revision.current) setConnection(result);
    } catch (error) {
      if (current === revision.current) {
        setError(error.message);
        setConnection(previous => previous ?? { status: 'unavailable' });
      }
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const changed = (message, sender) => {
      if (message?.type === 'supabase:session-changed' && sender.id === chrome.runtime.id) {
        void request('SUPABASE_STATUS', {}, { background: true });
      }
    };
    chrome.runtime.onMessage.addListener(changed);
    void request('SUPABASE_STATUS', {}, { background: true });
    return () => {
      revision.current++;
      chrome.runtime.onMessage.removeListener(changed);
    };
  }, [request]);

  return { connection, busy, error, request };
}

type Account = Omit<ReturnType<typeof useSupabaseAccount>, 'connection'> & { connection: Connection };

export function SupabaseAccountGate({ children, compact = false }: { children: (account: Account) => any; compact?: boolean }) {
  const account = useSupabaseAccount();
  if (!account.connection) return <main className={`supabase-landing${compact ? ' supabase-landing-compact' : ''}`} aria-busy="true">
    <div className="supabase-sign-in-brand" role="status">
      <img src="icons/icon-48.png" width="36" height="36" alt="" />
      <span>Application Tracker</span>
    </div>
  </main>;
  const readyAccount = { ...account, connection: account.connection };
  if (readyAccount.connection.status === 'connected') return children(readyAccount);
  return <main className={`supabase-landing${compact ? ' supabase-landing-compact' : ''}`}>
    <SupabaseSettings account={readyAccount} landing />
  </main>;
}

export function SupabaseSettings({ account, landing = false }: { account: Account; landing?: boolean }) {
  const { connection, busy, error, request } = account;
  const [showPassword, setShowPassword] = useState(false);

  function signIn(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    form.elements.namedItem('password').value = '';
    setShowPassword(false);
    void request('SUPABASE_SIGN_IN', { email: values.get('email'), password: values.get('password') });
  }

  const message = error || connection.message;
  const status = connection.reason ? accessLabels.get(connection.reason) : undefined;
  return <section className={`prompt-settings${landing ? ' supabase-sign-in-card' : ''}`} aria-labelledby="supabase-title" aria-busy={busy}>
    {landing ? <header className="supabase-sign-in-heading">
      <div className="supabase-sign-in-brand">
        <img src="icons/icon-48.png" width="36" height="36" alt="" />
        <span>Application Tracker</span>
      </div>
      <h1 id="supabase-title">Sign in</h1>
    </header> : <header className="settings-pane-heading"><h2 id="supabase-title">Supabase account</h2></header>}
    {message && <p role="alert" className="prompt-message prompt-message-error">{message}</p>}
    {connection.status === 'signed-out' ? <form className="setup-group supabase-account-form" onSubmit={signIn}>
      <div className="setup-fields">
        <label>Email<input name="email" type="email" autoComplete="username" required maxLength={320} disabled={busy} /></label>
        <div className="supabase-password-field">
          <label htmlFor="supabase-password">Password</label>
          <div>
            <input id="supabase-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={1024} disabled={busy} />
            <button type="button" className="button button-secondary" aria-controls="supabase-password" disabled={busy} onClick={() => setShowPassword(visible => !visible)}>
              {showPassword ? 'Hide password' : 'Show password'}
            </button>
          </div>
        </div>
      </div>
      <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form> : <>
      <p role="status">{connection.status === 'connected' ? `Connected as ${connection.email}` :
        busy ? 'Checking connection…' : status ?? 'Connection unavailable'}</p>
      {connection.status === 'connected' && <p>{connection.role === 'admin' ? 'Administrator' : 'User'}</p>}
      {landing && connection.email && <p className="supabase-sign-in-email">{connection.email}</p>}
      <div className="prompt-picker-row">
        {connection.status === 'connected' && connection.role === 'admin' && <a className="button button-primary" href="#/settings/users">Manage users</a>}
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void request('SUPABASE_STATUS')}>Check connection</button>
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void request('SUPABASE_SIGN_OUT')}>Sign out</button>
      </div>
    </>}
  </section>;
}
