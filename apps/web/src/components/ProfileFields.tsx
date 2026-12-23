// Onboarding / profile fields (PLAN.md 16.1): city, diet (required), allergen chips + free text, budget, location.
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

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
export const input =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none';
const label = 'mb-1 block text-sm font-medium text-stone-700';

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
    <div className="space-y-4">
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
              className={`rounded-full border px-3 py-1 text-sm ${value.diet === k ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-stone-300'}`}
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
              className={`rounded-full border px-3 py-1 text-sm ${value.allergens.includes(a) ? 'border-red-400 bg-red-50 text-red-700' : 'border-stone-300'}`}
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
          <button
            type="button"
            onClick={addCustom}
            className="rounded-lg border border-stone-300 px-3 text-sm"
          >
            Add
          </button>
        </div>
        <p className="mt-1 text-xs text-stone-500">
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
          className="mt-2 text-sm text-brand-600 hover:underline"
        >
          📍 Use my location
        </button>
        {(geo || value.location) && (
          <span className="ml-2 text-xs text-stone-500">
            {geo || `${value.location!.lat}, ${value.location!.lng}`}
          </span>
        )}
      </div>
    </div>
  );
}
