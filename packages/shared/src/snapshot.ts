// Build-time catalogue snapshot (PLAN.md 8). Built by scripts/catalogue-build.ts and by the seed
// from the same inputs, so app_meta.catalogue_version always equals the bundled snapshot's version.
import type { CanonicalAllergen } from './dataset.js';
import type { DishSize } from './normalise.js';

export type SnapshotCity = {
  name: string;
  centroidLat: number;
  centroidLng: number;
  avgSpeedKmph: number;
};

export type SnapshotRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  descriptionClean: string; // description_raw never leaves the database
  injectionFlagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  openHoursRaw: string;
  opensAt: string;
  closesAt: string;
  overnight: boolean;
  isOpen: boolean; // seed value; live value comes from the Postgres overlay
  priceBand: number;
  centreDistanceKm: number; // from the city centre (users without a pin, eval users)
};

export type SnapshotFamily = { id: string; name: string; cuisine: string };

export type SnapshotDish = {
  id: string;
  restaurantId: string;
  familyId: string;
  name: string;
  size: DishSize;
  style: string | null;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: CanonicalAllergen[];
  price: number;
  prepMinutes: number;
  rating: number;
};

export type SnapshotRedirect = {
  term: string;
  synonyms: string[];
  kind: 'nearest' | 'category' | 'unsupported';
  targetFamilyIds: string[];
  message: string;
};

export type CatalogueSnapshot = {
  version: string; // sha256 of the content below
  datasetSha256: string;
  cities: SnapshotCity[];
  families: SnapshotFamily[];
  restaurants: SnapshotRestaurant[];
  dishes: SnapshotDish[];
  medianPrice: Record<string, number>; // `${city}:${familyId}:${size}`
  redirects: SnapshotRedirect[];
};
