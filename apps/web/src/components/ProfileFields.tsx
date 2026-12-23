// Onboarding / profile fields (PLAN.md 16.1): city, diet (required), allergen chips + free text, budget, location.
import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { api } from '../lib/api';
import { btnSecondary, input, label, linkAccent } from '../lib/ui';

export type ProfileDraft = {
  city: string;
  diet: string;
  allergens: string[];
  default_budget: number;
  address_line: string;
  location: { lat: number; lng: number } | null;
};

const COMMON = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
  'fish',
  'sesame',
  'mustard',
];
const DIETS: Array<[string, string]> = [
  ['veg', 'Vegetarian'],
  ['eggetarian', 'Eggetarian'],
  ['jain', 'Jain'],
  ['nonveg', 'Non-veg'],
];
const chip = (on: boolean, tone: 'accent' | 'bad') =>
  `h-8 rounded-lg border px-3 text-sm transition-colors ${
    on
      ? tone === 'accent'
        ? 'border-accent/60 bg-accent/10 text-accent'
        : 'border-bad/60 bg-bad/10 text-bad'
      : 'border-line-strong text-fg-2 hover:text-fg'
  }`;

export function ProfileFields({
  value,
  onChange,
}: {
  value: ProfileDraft;
  onChange: (v: ProfileDraft) => void;
}) {
  const [cities, setCities] = useState<string[]>([]);
  const [custom, setCustom] = useState('');
  const [geo, setGeo] = useState('');
  useEffect(() => {
    api<{ cities: string[] }>('/api/catalogue/cities')
      .then((r) => setCities(r.cities))
      .catch(() => undefined);
  }, []);
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...value, ...patch });
  const toggle = (a: string) =>
    set({
      allergens: value.allergens.includes(a)
        ? value.allergens.filter((x) => x !== a)
        : [...value.allergens, a],
    });
  const addCustom = () => {
    const a = custom.trim().toLowerCase();
    if (a && !value.allergens.includes(a)) set({ allergens: [...value.allergens, a] });
    setCustom('');
  };
  const locate = () => {
    if (!navigator.geolocation) return setGeo('Location is not available in this browser.');
    setGeo('Locating…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        set({
          location: { lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5) },
        });
        setGeo('Location set.');
      },
      () => setGeo('Could not get your location.'),
    );
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={label}>City</label>
          <select
            className={input}
            value={value.city}
            onChange={(e) => set({ city: e.target.value })}
            required
          >
            <option value="">Choose…</option>
            {cities.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label}>Usual budget (₹)</label>
          <input
            className={input}
            type="number"
            min={50}
            max={100000}
            value={value.default_budget}
            onChange={(e) => set({ default_budget: Number(e.target.value) })}
          />
        </div>
      </div>
      <div>
        <label className={label}>Diet</label>
        <div className="flex flex-wrap gap-2">
          {DIETS.map(([k, name]) => (
            <button
              type="button"
              key={k}
              onClick={() => set({ diet: k })}
              className={chip(value.diet === k, 'accent')}
              aria-pressed={value.diet === k}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div>
        <label className={label}>Allergies</label>
        <div className="flex flex-wrap gap-2">
          {[...COMMON, ...value.allergens.filter((a) => !COMMON.includes(a))].map((a) => (
            <button
              type="button"
              key={a}
              onClick={() => toggle(a)}
              className={chip(value.allergens.includes(a), 'bad')}
              aria-pressed={value.allergens.includes(a)}
            >
              {a.replace('_', ' ')}
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            className={input}
            placeholder="Something else (e.g. kiwi)"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustom();
              }
            }}
          />
          <button type="button" onClick={addCustom} className={btnSecondary}>
            Add
          </button>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          We'll match anything else against dish and ingredient names.
        </p>
      </div>
      <div>
        <label className={label}>Delivery address (optional)</label>
        <input
          className={input}
          value={value.address_line}
          onChange={(e) => set({ address_line: e.target.value })}
        />
        <button
          type="button"
          onClick={locate}
          className={`mt-2 inline-flex items-center gap-1.5 text-sm ${linkAccent}`}
        >
          <MapPin size={16} strokeWidth={1.5} aria-hidden />
          Use my location
        </button>
        {(geo || value.location) && (
          <span className="ml-2 text-xs text-muted">
            {geo || `${value.location!.lat}, ${value.location!.lng}`}
          </span>
        )}
      </div>
    </div>
  );
}
