import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../lib/auth';

const link = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-brand-100 text-brand-700' : 'text-stone-600 hover:bg-stone-100'}`;

export function Layout() {
  const { profile, logout } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-stone-200 bg-white px-4 py-2">
        <span className="mr-4 text-lg font-bold text-brand-600">🧞 Twiggy Genie</span>
        <NavLink to="/" end className={link}>
          Chat
        </NavLink>
        <NavLink to="/orders" className={link}>
          Orders
        </NavLink>
        <NavLink to="/settings/profile" className={link}>
          Settings
        </NavLink>
        <span className="ml-auto hidden text-xs text-stone-500 sm:inline">
          {profile?.email} · {profile?.city} · {profile?.diet}
        </span>
        <button
          onClick={() => void logout()}
          className="rounded-lg px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100"
        >
          Log out
        </button>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}

export function SettingsLayout() {
  return (
    <div className="mx-auto flex h-full max-w-4xl gap-6 overflow-y-auto p-6">
      <nav className="flex w-40 shrink-0 flex-col gap-1">
        {['profile', 'memory', 'connect', 'security'].map((p) => (
          <NavLink key={p} to={`/settings/${p}`} className={link}>
            {p[0]!.toUpperCase() + p.slice(1)}
          </NavLink>
        ))}
      </nav>
      <section className="min-w-0 flex-1">
        <Outlet />
      </section>
    </div>
  );
}
