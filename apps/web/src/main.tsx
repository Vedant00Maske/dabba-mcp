import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [health, setHealth] = useState('checking…');
  useEffect(() => {
    fetch('/api/healthz')
      .then((r) => r.json())
      .then((b: { ok: boolean }) => setHealth(b.ok ? 'API ok' : 'API not ok'))
      .catch(() => setHealth('API unreachable'));
  }, []);
  return (
    <main>
      <h1>Twiggy Genie</h1>
      <p>{health}</p>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
