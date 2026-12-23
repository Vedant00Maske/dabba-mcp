import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { btnDanger, btnPrimary, card, input, pageTitle } from '../../lib/ui';

type Session = {
  id: string;
  device: string | null;
  created_at: string;
  last_used_at: string;
  current: boolean;
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function SecuritySettings() {
  const { logout } = useAuth();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    api<{ sessions: Session[] }>('/api/me/sessions')
      .then((r) => setSessions(r.sessions))
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  const change = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      await api('/api/me/password', { body: { current_password: current, new_password: next } });
      setCurrent('');
      setNext('');
      setMsg('Password changed. Other devices were logged out.');
      load();
    } catch (err) {
      setMsg((err as ApiError).message);
    }
  };
  const revoke = async (id: string) => {
    await api(`/api/me/sessions/${id}`, { method: 'DELETE' }).catch(() => undefined);
    load();
  };
  return (
    <div className="space-y-4">
      <h1 className={`${pageTitle} mb-6`}>Security</h1>
      <form onSubmit={change} className={`${card} space-y-3 p-5`}>
        <h2 className="text-sm font-medium">Change password</h2>
        <input
          className={input}
          type="password"
          placeholder="Current password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
        <input
          className={input}
          type="password"
          placeholder="New password (10+ characters)"
          minLength={10}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          required
        />
        <div className="flex items-center gap-3">
          <button className={btnPrimary}>Change password</button>
          {msg && <span className="text-sm text-fg-2">{msg}</span>}
        </div>
      </form>
      <div className={`${card} p-5`}>
        <h2 className="mb-2 text-sm font-medium">Active sessions</h2>
        <ul className="divide-y divide-line text-sm">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between py-3">
              <span className="min-w-0">
                <span className="block truncate">{s.device ?? 'Unknown device'}</span>
                <span className="text-xs text-muted">
                  {s.current ? 'This device · ' : ''}last used {when(s.last_used_at)}
                </span>
              </span>
              {!s.current && (
                <button
                  onClick={() => void revoke(s.id)}
                  className="ml-3 text-xs text-bad transition-colors hover:text-fg"
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
        <button onClick={() => void logout(true)} className={`${btnDanger} mt-4`}>
          Log out everywhere
        </button>
      </div>
    </div>
  );
}
