import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { Profile } from '../../lib/types';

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
      <h1 className="text-xl font-semibold">Memory</h1>
      <label className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-4">
        <input type="checkbox" checked={p.memory_enabled} onChange={() => void toggle()} />
        <span>
          <span className="font-medium">Let Genie remember my preferences</span>
          <span className="block text-sm text-stone-500">
            Used to suggest your usual order. Turning this off stops Genie using it.
          </span>
        </span>
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
        <h2 className="mb-2 font-medium">What Genie knows about you</h2>
        <ul className="space-y-1 text-stone-700">
          <li>City: {p.city}</li>
          <li>Diet: {p.diet}</li>
          <li>
            Allergies: {p.allergens.map((a) => a.name.replace('_', ' ')).join(', ') || 'none'}
          </li>
          <li>Usual budget: ₹{p.default_budget}</li>
        </ul>
        <p className="mt-3 text-xs text-stone-500">
          Change these under Profile. Conversations are kept so you can come back to them; delete
          one from the chat history.
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-stone-700">
        <h2 className="mb-2 font-medium">Voice and weather</h2>
        <p>
          The 🎤 button uses your browser's own speech service (Google in Chrome, Microsoft in
          Edge): your audio goes to them, not to Twiggy, and only the text reaches Genie. Replies
          read aloud are spoken by your device. Weather for suggestions comes from Open-Meteo using
          your city's centre, never your address.
        </p>
      </div>
    </div>
  );
}
