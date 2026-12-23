import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '../lib/auth';
import { btnPrimary } from '../lib/ui';

/** The product name in the interface family; no emoji or gradient mark. */
export function Wordmark() {
  return (
    <span className="whitespace-nowrap text-base font-medium tracking-tight text-fg">
      Twiggy Genie
    </span>
  );
}

/** The floating, centred nav bar used on every page. */
const pill =
  'mx-auto flex w-fit max-w-full items-center rounded-full border border-line bg-surface/85 shadow-[0_8px_24px_rgb(0_0_0/0.35)] backdrop-blur-md';

const pillButton = btnPrimary.replace('rounded-lg', 'rounded-full');

const link = ({ isActive }: { isActive: boolean }) =>
  `flex h-8 items-center rounded-full px-3 text-sm whitespace-nowrap transition-colors ${isActive ? 'bg-raised text-fg shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]' : 'text-fg-2 hover:text-fg'}`;

const DIET: Record<string, string> = {
  veg: 'Vegetarian',
  eggetarian: 'Eggetarian',
  jain: 'Jain',
  nonveg: 'Non-veg',
};

/** Public pages (landing, log in, sign up): fixed over the page, so pages leave room at the top. */
export function PublicNav() {
  const { profile } = useAuth();
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 px-3 pt-3">
      <nav className={`${pill} pointer-events-auto h-14 gap-5 py-2 pr-2 pl-5`}>
        <Link to="/">
          <Wordmark />
        </Link>
        <div className="hidden items-center gap-5 text-sm text-fg-2 sm:flex">
          <a href="/#how" className="transition-colors hover:text-fg">
            How it works
          </a>
          <a href="/#agents" className="transition-colors hover:text-fg">
            For agents
          </a>
        </div>
        {profile ? (
          <Link to="/chat" className={pillButton}>
            Open Genie
          </Link>
        ) : (
          <div className="flex items-center gap-4">
            <Link to="/login" className="text-sm text-fg-2 transition-colors hover:text-fg">
              Log in
            </Link>
            <Link to="/signup" className={pillButton}>
              Get started
            </Link>
          </div>
        )}
      </nav>
    </header>
  );
}

export function Layout() {
  const { profile, logout } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 px-3 pt-3 pb-2">
        <nav className={`${pill} h-12 gap-1 px-1.5`}>
          <Link to="/" className="mr-4 hidden pl-2.5 sm:block">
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
          <span className="ml-3 hidden truncate border-l border-line pl-4 text-xs text-muted md:inline">
            {profile?.email} · {profile?.city} · {DIET[profile?.diet ?? ''] ?? profile?.diet}
          </span>
          <button
            onClick={() => void logout()}
            className="flex h-8 items-center rounded-full px-3 text-sm whitespace-nowrap text-fg-2 transition-colors hover:bg-raised hover:text-fg"
          >
            Log out
          </button>
        </nav>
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
