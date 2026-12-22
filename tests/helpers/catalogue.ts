import { createCatalogue } from '../../apps/server/src/modules/catalogue/catalogue.js';
import type { UserProfile } from '../../apps/server/src/modules/profile/types.js';
import {
  normaliseAllergens,
  type City,
  type Diet,
} from '../../apps/server/src/modules/profile/normalise.js';
import type { SearchDeps } from '../../apps/server/src/modules/search/search.js';
import { loadRawDataset } from '../../scripts/lib/raw.js';
import { buildSnapshot } from '../../scripts/lib/catalogue.js';

export const snapshot = buildSnapshot(loadRawDataset());

export function testDeps(over: Partial<SearchDeps> = {}): SearchDeps {
  return {
    catalogue: createCatalogue(snapshot),
    roadFactor: 1.3,
    maxDeliveryKm: 15,
    enforceOpenHours: false,
    now: new Date('2026-12-22T08:00:00Z'), // 13:30 IST
    ...over,
  };
}

export function testProfile(
  city: City,
  diet: Diet,
  allergens: string[] = [],
  over: Partial<UserProfile> = {},
): UserProfile {
  return {
    userId: '00000000-0000-0000-0000-000000000001',
    kind: 'eval',
    email: null,
    displayName: null,
    city,
    addressLine: null,
    lat: null,
    lng: null,
    diet,
    allergens: normaliseAllergens(allergens).allergens.map(({ allergen, isCanonical }) => ({
      allergen,
      isCanonical,
    })),
    defaultBudget: 500,
    memoryEnabled: true,
    ...over,
  };
}
