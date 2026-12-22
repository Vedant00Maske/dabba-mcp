import type { City, Diet } from './normalise.js';

/** Loaded from Postgres (users + user_allergens); never from request bodies or tool arguments. */
export type UserProfile = {
  userId: string;
  kind: 'regular' | 'eval';
  email: string | null;
  displayName: string | null;
  city: City;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: Array<{ allergen: string; isCanonical: boolean }>;
  defaultBudget: number;
  memoryEnabled: boolean;
};
