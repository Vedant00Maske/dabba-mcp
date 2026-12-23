import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setAuthLostHandler } from './api';
import type { Profile } from './types';

type Auth = {
  profile: Profile | null;
  loading: boolean;
  setProfile: (p: Profile | null) => void;
  logout: (everywhere?: boolean) => Promise<void>;
};
const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setAuthLostHandler(() => setProfile(null)); // any other auth failure → the router sends to /login
    api<{ profile: Profile }>('/api/me')
      .then((r) => setProfile(r.profile))
      .catch(() => setProfile(null))
      .finally(() => setLoading(false));
  }, []);
  const logout = useCallback(async (everywhere = false) => {
    await api(everywhere ? '/api/auth/logout-all' : '/api/auth/logout', { method: 'POST' }).catch(
      () => undefined,
    );
    setProfile(null);
  }, []);
  return <Ctx.Provider value={{ profile, loading, setProfile, logout }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx)!;
