import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { Profile } from '../../lib/types';
import { card, pageTitle } from '../../lib/ui';

export function MemorySettings() {
  const { profile, setProfile } = useAuth();
  const [error, setError] = useState('');
  const toggle = async () => {
    setError('');
    try {
      setProfile(
        (
          await api<{ profile: Profile }>('/api/me', {
            method: 'PATCH',
            body: { memory_enabled: !profile!.memory_enabled },
          })
        ).profile,
      );
    } catch (e) {
      setError((e as ApiError).message);
    }
  };
  const p = profile!;
  return (
    <div className="space-y-4">
      <h1 className={`${pageTitle} mb-6`}>Memory</h1>
      <label className={`${card} flex cursor-pointer items-start gap-3 p-5`}>
        <input
          type="checkbox"
          checked={p.memory_enabled}
          onChange={() => void toggle()}
          className="mt-1"
        />
        <span>
          <span className="text-sm font-medium">Let Genie remember my preferences</span>
          <span className="mt-0.5 block text-sm text-fg-2">
            Used to suggest your usual order. Turning this off stops Genie using it.
          </span>
        </span>
      </label>
      {error && <p className="text-sm text-bad">{error}</p>}
      <div className={`${card} p-5 text-sm`}>
        <h2 className="mb-3 font-medium">What Genie knows about you</h2>
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-fg-2">
          <dt className="text-muted">City</dt>
          <dd>{p.city}</dd>
          <dt className="text-muted">Diet</dt>
          <dd>{p.diet}</dd>
          <dt className="text-muted">Allergies</dt>
          <dd>{p.allergens.map((a) => a.name.replace('_', ' ')).join(', ') || 'none'}</dd>
          <dt className="text-muted">Usual budget</dt>
          <dd className="tabular-nums">₹{p.default_budget}</dd>
        </dl>
        <p className="mt-4 border-t border-line pt-3 text-xs leading-5 text-muted">
          Change these under Profile. Conversations are kept so you can come back to them; delete
          one from the chat history.
        </p>
      </div>
      <div className={`${card} p-5 text-sm`}>
        <h2 className="mb-2 font-medium">Voice and weather</h2>
        <p className="leading-6 text-fg-2">
          The microphone button uses your browser's own speech service (Google in Chrome, Microsoft
          in Edge): your audio goes to them, not to Twiggy, and only the text reaches Genie. Replies
          read aloud are spoken by your device. Weather for suggestions comes from Open-Meteo using
          your city's centre, never your address.
        </p>
      </div>
    </div>
  );
}
