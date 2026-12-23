import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Profile } from '../lib/types';
import { input, ProfileFields, type ProfileDraft } from '../components/ProfileFields';

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="mb-1 text-2xl font-bold text-brand-600">🧞 Twiggy Genie</div>
        <h1 className="mb-6 text-stone-600">{title}</h1>
        {children}
      </div>
    </div>
  );
}
const button =
  'w-full rounded-lg bg-brand-600 py-2 font-medium text-white hover:bg-brand-700 disabled:opacity-50';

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
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={button} disabled={busy}>
          Log in
        </button>
      </form>
      <p className="mt-4 text-sm text-stone-600">
        New here?{' '}
        <Link to="/signup" className="text-brand-600 hover:underline">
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
    <Shell title="Create your account. Genie uses your diet and allergies on every order.">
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
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={button} disabled={busy}>
          Create account
        </button>
      </form>
      <p className="mt-4 text-sm text-stone-600">
        Have an account?{' '}
        <Link to="/login" className="text-brand-600 hover:underline">
          Log in
        </Link>
      </p>
    </Shell>
  );
}
