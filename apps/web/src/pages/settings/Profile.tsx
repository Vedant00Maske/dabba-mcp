import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { Profile } from '../../lib/types';
import { ProfileFields, type ProfileDraft } from '../../components/ProfileFields';
import { btnPrimary, pageTitle } from '../../lib/ui';

export function ProfileSettings() {
  const { profile, setProfile } = useAuth();
  const p = profile!;
  const [draft, setDraft] = useState<ProfileDraft>({
    city: p.city,
    diet: p.diet,
    allergens: p.allergens.map((a) => a.name),
    default_budget: p.default_budget,
    address_line: p.address_line ?? '',
    location: p.location,
  });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const r = await api<{ profile: Profile; dropped_allergens: string[] }>('/api/me', {
        method: 'PATCH',
        body: { ...draft, address_line: draft.address_line.trim() || null },
      });
      setProfile(r.profile);
      setMsg(
        r.dropped_allergens.length ? `Saved. Ignored: ${r.dropped_allergens.join(', ')}` : 'Saved.',
      );
    } catch (err) {
      setMsg((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-6">
      <div>
        <h1 className={pageTitle}>Profile</h1>
        <p className="mt-2 text-sm text-fg-2">
          Genie and every connected agent check each dish against these.
        </p>
      </div>
      <ProfileFields value={draft} onChange={setDraft} />
      <div className="flex items-center gap-3">
        <button disabled={busy} className={btnPrimary}>
          Save
        </button>
        {msg && <span className="text-sm text-fg-2">{msg}</span>}
      </div>
    </form>
  );
}
