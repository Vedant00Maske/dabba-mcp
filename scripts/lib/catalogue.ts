// Normalisation (PLAN.md 6.2) + snapshot build (6.5). Deterministic: same inputs → same version.
import { createHash } from 'node:crypto';
import {
  haversineKm,
  parseDishName,
  parseOpenHours,
  scanDescription,
  slugify,
  type CatalogueSnapshot,
  type SnapshotCity,
  type SnapshotDish,
  type SnapshotFamily,
  type SnapshotRedirect,
  type SnapshotRestaurant,
} from '@twiggy/shared';
import type { RawDataset } from './raw.js';
import { checkRedirects, loadDishFacts, loadRedirects } from './enrichment.js';

export const DEFAULT_AVG_SPEED_KMPH = 20;

/** Seed-only fields that must never reach the snapshot (and so never reach clients or LLMs). */
export type NormalisedRestaurant = SnapshotRestaurant & {
  descriptionRaw: string;
  injectionReasons: string[];
};

export type NormalisedDataset = {
  cities: SnapshotCity[];
  families: SnapshotFamily[];
  restaurants: NormalisedRestaurant[];
  dishes: SnapshotDish[];
  medianPrice: Record<string, number>;
  redirects: SnapshotRedirect[];
  datasetSha256: string;
  enrichmentVersion: string;
  unreviewedFamilies: string[];
};

const byKey =
  <T>(key: (t: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function normaliseDataset(ds: RawDataset): NormalisedDataset {
  // City centres = mean of the city's restaurant coordinates.
  const coords = new Map<string, { lat: number; lng: number }[]>();
  for (const r of ds.restaurants) coords.set(r.city, [...(coords.get(r.city) ?? []), r]);
  const cities: SnapshotCity[] = [...coords]
    .map(([name, pts]) => ({
      name,
      centroidLat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
      centroidLng: pts.reduce((s, p) => s + p.lng, 0) / pts.length,
      avgSpeedKmph: DEFAULT_AVG_SPEED_KMPH,
    }))
    .sort(byKey((c) => c.name));
  const cityByName = new Map(cities.map((c) => [c.name, c]));

  const restaurants: NormalisedRestaurant[] = ds.restaurants
    .map((r) => {
      const hours = parseOpenHours(r.open_hours);
      const scan = scanDescription(r.description, r);
      const centre = cityByName.get(r.city)!;
      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        descriptionRaw: r.description,
        descriptionClean: scan.clean,
        injectionFlagged: scan.flagged,
        injectionReasons: scan.reasons,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHoursRaw: r.open_hours,
        opensAt: hours.opensAt,
        closesAt: hours.closesAt,
        overnight: hours.overnight,
        isOpen: r.is_open,
        priceBand: r.price_band,
        centreDistanceKm: haversineKm({ lat: centre.centroidLat, lng: centre.centroidLng }, r),
      };
    })
    .sort(byKey((r) => r.id));
  const restaurantById = new Map(restaurants.map((r) => [r.id, r]));

  const families = new Map<string, { id: string; name: string; cuisine: string }>();
  const dishes: SnapshotDish[] = ds.dishes
    .map((d) => {
      const parsed = parseDishName(d.name);
      const familyId = slugify(parsed.family);
      const cuisine = restaurantById.get(d.restaurant_id)!.cuisine;
      const existing = families.get(familyId);
      if (existing && existing.cuisine !== cuisine)
        throw new Error(
          `Family ${familyId} appears under cuisines ${existing.cuisine} and ${cuisine}`,
        );
      families.set(familyId, { id: familyId, name: parsed.family, cuisine });
      return {
        id: d.id,
        restaurantId: d.restaurant_id,
        familyId,
        name: d.name,
        size: parsed.size,
        style: parsed.style,
        vegType: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: [...d.allergens].sort(),
        price: d.price,
        prepMinutes: d.prep_minutes,
        rating: d.rating,
      };
    })
    .sort(byKey((d) => d.id));

  const prices = new Map<string, number[]>();
  for (const d of dishes) {
    const key = `${restaurantById.get(d.restaurantId)!.city}:${d.familyId}:${d.size}`;
    prices.set(key, [...(prices.get(key) ?? []), d.price]);
  }
  const medianPrice = Object.fromEntries(
    [...prices].sort(byKey(([k]) => k)).map(([k, v]) => [k, median(v)]),
  );

  const facts = loadDishFacts(new Set(families.keys()), new Set(cities.map((c) => c.name)));
  const familyList: SnapshotFamily[] = [...families.values()]
    .sort(byKey((f) => f.id))
    .map((f) => ({ ...f, ...facts.families.get(f.id)! }));
  const redirects = loadRedirects();
  const redirectErrors = checkRedirects(redirects, new Set(familyList.map((f) => f.id)));
  if (redirectErrors.length) throw new Error(`Invalid redirects: ${redirectErrors.join('; ')}`);

  return {
    cities,
    families: familyList,
    restaurants,
    dishes,
    medianPrice,
    redirects,
    datasetSha256: ds.datasetSha256,
    enrichmentVersion: facts.version,
    unreviewedFamilies: facts.unreviewed,
  };
}

export function snapshotFromNormalised(n: NormalisedDataset): CatalogueSnapshot {
  const content = {
    datasetSha256: n.datasetSha256,
    cities: n.cities,
    families: n.families,
    // Strip seed-only fields explicitly (raw descriptions must never be bundled).
    restaurants: n.restaurants.map(({ descriptionRaw: _r, injectionReasons: _i, ...rest }) => rest),
    dishes: n.dishes,
    medianPrice: n.medianPrice,
    redirects: n.redirects,
  };
  const version = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  return { version, ...content };
}

export function buildSnapshot(ds: RawDataset): CatalogueSnapshot {
  return snapshotFromNormalised(normaliseDataset(ds));
}
