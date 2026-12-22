// In-memory catalogue (PLAN.md 8): built from the bundled snapshot, plus a live open/available overlay
// read from Postgres and cached for 60 s. Checkout never trusts this; it re-reads Postgres.
import { eq } from 'drizzle-orm';
import { dishes as dishesTable, restaurants as restaurantsTable, type Db } from '@twiggy/db';
import type {
  CatalogueSnapshot,
  SnapshotCity,
  SnapshotDish,
  SnapshotRedirect,
  SnapshotRestaurant,
} from '@twiggy/shared';
import type { SafetyFamily } from '../safety/evaluate.js';

export type Family = SafetyFamily & { id: string; cuisine: string };
export type Restaurant = SnapshotRestaurant;
export type Dish = SnapshotDish;

export type Catalogue = {
  version: string;
  cities: Map<string, SnapshotCity>;
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  families: Map<string, Family>;
  restaurantsByCity: Map<string, string[]>;
  dishesByRestaurant: Map<string, string[]>;
  siblings: Map<string, string[]>; // `${restaurantId}:${familyId}` → dish ids (size/style variants)
  medianPrice: Map<string, number>;
  redirects: SnapshotRedirect[];
  cuisines: string[];
  overlay: { isOpen: Map<string, boolean>; unavailable: Set<string>; loadedAt: number };
};

const OVERLAY_TTL_MS = 60_000;

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}

export function createCatalogue(snap: CatalogueSnapshot): Catalogue {
  const restaurants = new Map(snap.restaurants.map((r) => [r.id, r]));
  const dishes = new Map(snap.dishes.map((d) => [d.id, d]));
  // Enrichment fields stay empty until M8 fills dish_facts.v1.json.
  const families = new Map<string, Family>(
    snap.families.map((f) => [
      f.id,
      {
        ...f,
        aliases: [],
        typicalIngredients: [],
        mayContain: [],
        jainConflicts: [],
        definingAllergens: [],
      },
    ]),
  );
  const restaurantsByCity = new Map<string, string[]>();
  for (const r of snap.restaurants) push(restaurantsByCity, r.city, r.id);
  const dishesByRestaurant = new Map<string, string[]>();
  const siblings = new Map<string, string[]>();
  for (const d of snap.dishes) {
    push(dishesByRestaurant, d.restaurantId, d.id);
    push(siblings, `${d.restaurantId}:${d.familyId}`, d.id);
  }
  return {
    version: snap.version,
    cities: new Map(snap.cities.map((c) => [c.name, c])),
    restaurants,
    dishes,
    families,
    restaurantsByCity,
    dishesByRestaurant,
    siblings,
    medianPrice: new Map(Object.entries(snap.medianPrice)),
    redirects: snap.redirects,
    cuisines: [...new Set(snap.restaurants.map((r) => r.cuisine))].sort(),
    overlay: {
      isOpen: new Map(snap.restaurants.map((r) => [r.id, r.isOpen])),
      unavailable: new Set(),
      loadedAt: 0,
    },
  };
}

export const isRestaurantOpen = (cat: Catalogue, id: string) => cat.overlay.isOpen.get(id) ?? false;
export const isDishAvailable = (cat: Catalogue, id: string) => !cat.overlay.unavailable.has(id);

/** Refreshes the live flags if older than 60 s. Errors keep the previous overlay (search stays up). */
export async function refreshOverlay(
  cat: Catalogue,
  db: Db,
  now = Date.now(),
  force = false,
): Promise<void> {
  if (!force && now - cat.overlay.loadedAt < OVERLAY_TTL_MS) return;
  const [open, unavailable] = await Promise.all([
    db.select({ id: restaurantsTable.id, isOpen: restaurantsTable.isOpen }).from(restaurantsTable),
    db.select({ id: dishesTable.id }).from(dishesTable).where(eq(dishesTable.isAvailable, false)),
  ]);
  cat.overlay = {
    isOpen: new Map(open.map((r) => [r.id, r.isOpen])),
    unavailable: new Set(unavailable.map((d) => d.id)),
    loadedAt: now,
  };
}
