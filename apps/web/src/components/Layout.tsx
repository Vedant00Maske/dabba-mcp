import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '../lib/auth';
import { btnQuiet } from '../lib/ui';

/** The product name in the interface family; no emoji or gradient mark. */
export function Wordmark() {
  return (
    <span className="whitespace-nowrap text-base font-medium tracking-tight text-fg">
      Twiggy Genie
    </span>
  );
}

const link = ({ isActive }: { isActive: boolean }) =>
  `flex h-8 items-center rounded-lg px-2.5 text-sm whitespace-nowrap transition-colors ${isActive ? 'bg-raised text-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]' : 'text-fg-2 hover:text-fg'}`;

const DIET: Record<string, string> = {
  veg: 'Vegetarian',
  eggetarian: 'Eggetarian',
  jain: 'Jain',
  nonveg: 'Non-veg',
};

export function Layout() {
  const { profile, logout } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-line bg-deep px-4">
        <Link to="/" className="mr-2 sm:mr-5">
          <Wordmark />
        </Link>
        <NavLink to="/chat" className={link}>
          Chat
        </NavLink>
        <NavLink to="/orders" className={link}>
          Orders
        </NavLink>
        <NavLink to="/settings/profile" className={link}>
          Settings
        </NavLink>
        <span className="ml-auto hidden truncate pr-3 text-xs text-muted md:inline">
          {profile?.email} · {profile?.city} · {DIET[profile?.diet ?? ''] ?? profile?.diet}
        </span>
        <button onClick={() => void logout()} className={`${btnQuiet} ml-auto md:ml-0`}>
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
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-8 md:flex-row md:gap-10">
        <nav className="flex shrink-0 gap-1 md:w-48 md:flex-col">
          {['profile', 'memory', 'connect', 'security'].map((p) => (
            <NavLink key={p} to={`/settings/${p}`} className={link}>
              {p[0]!.toUpperCase() + p.slice(1)}
            </NavLink>
          ))}
        </nav>
        <section className="min-w-0 max-w-2xl flex-1">
          <Outlet />
        </section>
      </div>
    </div>
  );
}
