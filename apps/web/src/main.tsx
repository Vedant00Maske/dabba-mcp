import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './index.css';
import { AuthProvider, useAuth } from './lib/auth';
import { Layout, SettingsLayout } from './components/Layout';
import { Login, Signup } from './pages/Auth';
import { Chat } from './pages/Chat';
import { Landing } from './pages/Landing';
import { OrderDetail, Orders } from './pages/Orders';
import { ProfileSettings } from './pages/settings/Profile';
import { MemorySettings } from './pages/settings/Memory';
import { ConnectSettings } from './pages/settings/Connect';
import { SecuritySettings } from './pages/settings/Security';

function Protected({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return <div className="p-8 text-sm text-muted">Loading…</div>;
  return profile ? children : <Navigate to="/login" replace />;
}
function GuestOnly({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return null;
  return profile ? <Navigate to="/chat" replace /> : children;
}

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  {
    path: '/login',
    element: (
      <GuestOnly>
        <Login />
      </GuestOnly>
    ),
  },
  {
    path: '/signup',
    element: (
      <GuestOnly>
        <Signup />
      </GuestOnly>
    ),
  },
  {
    element: (
      <Protected>
        <Layout />
      </Protected>
    ),
    children: [
      { path: '/chat', element: <Chat /> },
      { path: '/orders', element: <Orders /> },
      { path: '/orders/:id', element: <OrderDetail /> },
      {
        path: '/settings',
        element: <SettingsLayout />,
        children: [
          { index: true, element: <Navigate to="profile" replace /> },
          { path: 'profile', element: <ProfileSettings /> },
          { path: 'memory', element: <MemorySettings /> },
          { path: 'connect', element: <ConnectSettings /> },
          { path: 'security', element: <SecuritySettings /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  </StrictMode>,
);
