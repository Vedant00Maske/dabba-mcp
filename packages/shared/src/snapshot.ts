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

export type NutrientRange = { min: number; median: number; max: number };
/** Per 100 g, from data/enrichment/dish_facts.v1.json (PLAN.md 6.4.3). */
export type FamilyNutrition = {
  kcal: NutrientRange | null;
  protein_g: NutrientRange | null;
  carbs_g: NutrientRange | null;
  fat_g: NutrientRange | null;
  fibre_g: NutrientRange | null;
  sourceCount: number;
  confidence: 'high' | 'low';
};
export type Confidence = 'high' | 'low';

/** Dataset fields plus reviewed enrichment (empty values where enrichment has nothing). */
export type SnapshotFamily = {
  id: string;
  name: string;
  cuisine: string;
  aliases: string[];
  course: string[];
  served: 'hot' | 'cold' | 'any' | null;
  weight: 'light' | 'medium' | 'heavy' | null;
  flavor: string[];
  region: string | null;
  localFavouriteIn: string[];
  typicalIngredients: string[];
  mayContain: Array<{ allergen: string; because?: string; confidence: Confidence }>;
  jainConflicts: Array<{ ingredient: string; confidence: Confidence }>;
  definingAllergens: string[];
  pairsWith: string[];
  nutrition: FamilyNutrition | null;
  portionG: Partial<Record<DishSize, [number, number]>> | null;
  blurb: string | null;
  image: { url: string; credit: string; license: string; sourceUrl: string } | null;
};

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
