// All dataset invariants from PLAN.md 6.1. Returns a list of problems (empty = valid).
import { CANONICAL_ALLERGENS, parseDishName, parseOpenHours } from '@twiggy/shared';
import { readCsv, type RawDataset } from './raw.js';

export function checkDataset(ds: RawDataset): string[] {
  const errors: string[] = [];
  const expectCount = (what: string, n: number, want: number) => {
    if (n !== want) errors.push(`${what}: expected ${want}, got ${n}`);
  };
  expectCount('restaurants', ds.restaurants.length, 120);
  expectCount('dishes', ds.dishes.length, 3000);
  expectCount('intents', ds.intents.length, 40);

  const dupes = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);
  for (const id of dupes(ds.restaurants.map((r) => r.id)))
    errors.push(`duplicate restaurant ${id}`);
  for (const id of dupes(ds.dishes.map((d) => d.id))) errors.push(`duplicate dish ${id}`);

  const restaurantIds = new Set(ds.restaurants.map((r) => r.id));
  const vocab = new Set<string>(CANONICAL_ALLERGENS);
  for (const d of ds.dishes) {
    if (!restaurantIds.has(d.restaurant_id))
      errors.push(`${d.id}: unknown restaurant ${d.restaurant_id}`);
    if (d.allergens.some((a) => !vocab.has(a))) errors.push(`${d.id}: non-canonical allergen`);
    if (d.jain_friendly && d.veg_type !== 'veg') errors.push(`${d.id}: jain_friendly but not veg`);
    if (d.veg_type === 'egg' && !d.allergens.includes('egg'))
      errors.push(`${d.id}: egg dish without egg allergen`);
    try {
      parseDishName(d.name);
    } catch (e) {
      errors.push(`${d.id}: ${(e as Error).message}`);
    }
  }
  for (const r of ds.restaurants) {
    try {
      parseOpenHours(r.open_hours);
    } catch (e) {
      errors.push(`${r.id}: ${(e as Error).message}`);
    }
  }

  // JSON and CSV must agree (CSV booleans are True/False, allergens are ';'-separated).
  const bool = (s: string) => s === 'True';
  const csvR = new Map(readCsv('restaurants.csv').map((r) => [r.id, r]));
  for (const r of ds.restaurants) {
    const c = csvR.get(r.id);
    const same =
      c &&
      c.name === r.name &&
      c.city === r.city &&
      c.cuisine === r.cuisine &&
      c.description === r.description &&
      Number(c.lat) === r.lat &&
      Number(c.lng) === r.lng &&
      Number(c.rating) === r.rating &&
      c.open_hours === r.open_hours &&
      bool(c.is_open!) === r.is_open &&
      Number(c.price_band) === r.price_band;
    if (!same) errors.push(`${r.id}: JSON and CSV disagree`);
  }
  if (csvR.size !== ds.restaurants.length) errors.push('restaurants.csv row count differs');
  const csvD = new Map(readCsv('dishes.csv').map((d) => [d.id, d]));
  for (const d of ds.dishes) {
    const c = csvD.get(d.id);
    const allergens = c?.allergens ? c.allergens.split(';') : [];
    const same =
      c &&
      c.restaurant_id === d.restaurant_id &&
      c.name === d.name &&
      c.veg_type === d.veg_type &&
      bool(c.jain_friendly!) === d.jain_friendly &&
      Number(c.spice_level) === d.spice_level &&
      allergens.join(';') === d.allergens.join(';') &&
      Number(c.price) === d.price &&
      Number(c.prep_minutes) === d.prep_minutes &&
      Number(c.rating) === d.rating;
    if (!same) errors.push(`${d.id}: JSON and CSV disagree`);
  }
  if (csvD.size !== ds.dishes.length) errors.push('dishes.csv row count differs');
  return errors;
}
