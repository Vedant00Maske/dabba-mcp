import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { basket } from '@lucasmarkes/hairline';
import { Figure } from '../components/Figure';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Profile } from '../lib/types';
import { btnPrimary, input, linkAccent } from '../lib/ui';
import { ProfileFields, type ProfileDraft } from '../components/ProfileFields';
import { Wordmark } from '../components/Layout';

function Shell({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full">
      <div className="flex flex-1 justify-center px-6 py-10 lg:items-center">
        <div className="w-full max-w-md">
          <Link to="/">
            <Wordmark />
          </Link>
          <h1 className="mt-10 font-display text-3xl leading-tight">{title}</h1>
          {sub && <p className="mt-2 text-sm text-fg-2">{sub}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </div>
      <aside className="hidden w-[44%] shrink-0 flex-col items-center justify-center gap-6 border-l border-line bg-surface lg:flex">
        <Figure mount={basket} className="w-80" label="A wire basket" />
        <p className="text-sm text-muted">3,000 dishes · 120 restaurants · 6 cities</p>
      </aside>
    </div>
  );
}
const button = `${btnPrimary} w-full`;
const errorText = 'text-sm text-bad';
const foot = 'mt-6 text-sm text-fg-2';

export function Login() {
  const { setProfile } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setProfile(
        (await api<{ profile: Profile }>('/api/auth/login', { body: { email, password } })).profile,
      );
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Log in to order with Genie">
      <form onSubmit={submit} className="space-y-3">
        <input
          className={input}
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className={input}
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && <p className={errorText}>{error}</p>}
        <button className={button} disabled={busy}>
          Log in
        </button>
      </form>
      <p className={foot}>
        New here?{' '}
        <Link to="/signup" className={linkAccent}>
          Create an account
        </Link>
      </p>
    </Shell>
  );
}

export function Signup() {
  const { setProfile } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [draft, setDraft] = useState<ProfileDraft>({
    city: '',
    diet: '',
    allergens: [],
    default_budget: 500,
    address_line: '',
    location: null,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.city || !draft.diet) return setError('Choose your city and diet.');
    setBusy(true);
    setError('');
    try {
      const r = await api<{ profile: Profile }>('/api/auth/signup', {
        body: {
          email,
          password,
          city: draft.city,
          diet: draft.diet,
          allergens: draft.allergens,
          default_budget: draft.default_budget,
          ...(draft.address_line.trim() ? { address_line: draft.address_line.trim() } : {}),
          ...(draft.location ? { location: draft.location } : {}),
        },
      });
      setProfile(r.profile);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Create your account" sub="Genie uses your diet and allergies on every order">
      <form onSubmit={submit} className="space-y-4">
        <input
          className={input}
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className={input}
          type="password"
          placeholder="Password (10+ characters)"
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <ProfileFields value={draft} onChange={setDraft} />
        {error && <p className={errorText}>{error}</p>}
        <button className={button} disabled={busy}>
          Create account
        </button>
      </form>
      <p className={foot}>
        Have an account?{' '}
        <Link to="/login" className={linkAccent}>
          Log in
        </Link>
      </p>
    </Shell>
  );
}
