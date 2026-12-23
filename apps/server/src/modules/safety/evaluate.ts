// The guardrail engine (PLAN.md 9.4). Pure: no I/O. Rules run in order; the first BLOCK wins, WARNs collect.
import { isOpenNow } from '../catalogue/hours.js';
import type { Diet } from '../profile/normalise.js';

export type Status = 'ALLOW' | 'WARN' | 'BLOCK';
export type Rule =
  'restaurant_open' | 'availability' | 'diet' | 'allergen' | 'jain' | 'custom_allergen';
export type Check = {
  rule: Rule;
  result: 'pass' | 'warn' | 'fail';
  reason: string;
  source: 'dataset' | 'enrichment' | 'system';
  code?: string;
};
export type Verdict = { status: Status; checks: Check[]; warningCodes: string[] };

export type SafetyProfile = {
  diet: Diet;
  allergens: ReadonlyArray<{ allergen: string; isCanonical: boolean }>;
};
export type SafetyDish = {
  name: string;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  allergens: readonly string[];
  isAvailable: boolean;
};
export type Confidence = 'high' | 'low';
export type SafetyFamily = {
  name: string;
  aliases: readonly string[];
  typicalIngredients: readonly string[];
  mayContain: ReadonlyArray<{ allergen: string; because?: string; confidence: Confidence }>;
  jainConflicts: ReadonlyArray<{ ingredient: string; confidence: Confidence }>;
  definingAllergens: readonly string[];
};
export type SafetyRestaurant = { isOpen: boolean; opensAt: string; closesAt: string };
export type SafetyOptions = { enforceOpenHours: boolean; now: Date };

const DATASET_ALLERGENS = new Set([
  'dairy',
  'gluten',
  'soy',
  'peanut',
  'tree_nut',
  'egg',
  'shellfish',
]);
const label = (a: string) => a.replace(/_/g, ' ');
export const containsWord = (haystack: string, term: string) =>
  new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(e?s)?([^a-z]|$)`).test(
    haystack.toLowerCase(),
  );

export function dietAllows(
  diet: Diet,
  dish: Pick<SafetyDish, 'vegType' | 'jainFriendly'>,
): boolean {
  switch (diet) {
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType !== 'nonveg';
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
    case 'nonveg':
      return true;
  }
}

const DIET_LABEL: Record<Diet, string> = {
  veg: 'Vegetarian',
  eggetarian: 'Eggetarian',
  jain: 'Jain',
  nonveg: 'Non-vegetarian',
};

export function evaluateDish(
  profile: SafetyProfile,
  dish: SafetyDish,
  family: SafetyFamily,
  restaurant: SafetyRestaurant,
  opts: SafetyOptions,
): Verdict {
  const checks: Check[] = [];
  const block = (c: Omit<Check, 'result'>): Verdict => {
    checks.push({ ...c, result: 'fail' });
    return { status: 'BLOCK', checks, warningCodes: [] };
  };

  // 1. Restaurant open (is_open is the hard rule; hours only when enforced, D12)
  if (!restaurant.isOpen) {
    return block({
      rule: 'restaurant_open',
      reason: 'Restaurant is closed',
      source: 'dataset',
      code: 'RESTAURANT_CLOSED',
    });
  }
  if (opts.enforceOpenHours && !isOpenNow(restaurant.opensAt, restaurant.closesAt, opts.now)) {
    return block({
      rule: 'restaurant_open',
      reason: 'Restaurant is outside its opening hours',
      source: 'dataset',
      code: 'RESTAURANT_CLOSED',
    });
  }
  checks.push({
    rule: 'restaurant_open',
    result: 'pass',
    reason: 'Restaurant is open',
    source: 'dataset',
  });

  // 2. Availability
  if (!dish.isAvailable) {
    return block({
      rule: 'availability',
      reason: 'Dish is unavailable',
      source: 'system',
      code: 'DISH_UNAVAILABLE',
    });
  }

  // 3. Diet (dataset fields only)
  if (!dietAllows(profile.diet, dish)) {
    const why =
      profile.diet === 'jain' && dish.vegType === 'veg'
        ? 'Not marked Jain-friendly by the restaurant'
        : `Restaurant label is ${dish.vegType}; your diet is ${profile.diet}`;
    return block({ rule: 'diet', reason: why, source: 'dataset', code: 'DIET_BLOCKED' });
  }
  checks.push({
    rule: 'diet',
    result: 'pass',
    reason: `${DIET_LABEL[profile.diet]}: verified (restaurant label: ${dish.vegType}${dish.jainFriendly ? ', Jain-friendly' : ''})`,
    source: 'dataset',
  });

  // 4. Dataset-listed allergens: no override, ever (D9)
  const canonical = profile.allergens.filter((a) => a.isCanonical).map((a) => a.allergen);
  const listed = canonical.filter((a) => dish.allergens.includes(a));
  if (listed.length) {
    return block({
      rule: 'allergen',
      reason: `Contains ${listed.map(label).join(', ')} (restaurant-listed)`,
      source: 'dataset',
      code: 'ALLERGEN_BLOCKED',
    });
  }
  for (const a of canonical.filter((a) => DATASET_ALLERGENS.has(a))) {
    checks.push({
      rule: 'allergen',
      result: 'pass',
      reason: `${label(a)}: not in the restaurant's listed allergens`,
      source: 'dataset',
    });
  }

  // 5. Defining extended allergens (fish → Fish Fry), from enrichment (D11)
  const defining = profile.allergens
    .map((a) => a.allergen)
    .filter((a) => family.definingAllergens.includes(a));
  if (defining.length) {
    return block({
      rule: 'allergen',
      reason: `This dish is ${defining.map(label).join(', ')}-based`,
      source: 'enrichment',
      code: 'ALLERGEN_BLOCKED',
    });
  }

  // 6. Allergen that names the dish itself (custom terms, and extended ones before enrichment marks them)
  const nameTerms = profile.allergens
    .filter((a) => !DATASET_ALLERGENS.has(a.allergen))
    .map((a) => a.allergen);
  const names = [dish.name, family.name, ...family.aliases];
  const inName = nameTerms.filter((t) => names.some((n) => containsWord(n, t)));
  if (inName.length) {
    return block({
      rule: 'custom_allergen',
      reason: `Dish name mentions ${inName.join(', ')}, which you're allergic to`,
      source: 'system',
      code: 'ALLERGEN_BLOCKED',
    });
  }

  const warningCodes: string[] = [];
  const warn = (c: Omit<Check, 'result'> & { code: string }) => {
    checks.push({ ...c, result: 'warn' });
    warningCodes.push(c.code);
  };

  // 7. Custom allergen in typical ingredients
  for (const t of nameTerms) {
    if (family.typicalIngredients.some((i) => containsWord(i, t))) {
      warn({
        rule: 'custom_allergen',
        reason: `Usually made with ${t}; the restaurant doesn't list it`,
        source: 'enrichment',
        code: `MAY_CONTAIN_CUSTOM:${t}`,
      });
    }
  }
  // 8. "Usually contains" (high confidence only)
  const mine = new Set(profile.allergens.map((a) => a.allergen));
  for (const m of family.mayContain) {
    if (m.confidence === 'high' && mine.has(m.allergen)) {
      warn({
        rule: 'allergen',
        reason: `Note: usually contains ${label(m.allergen)}${m.because ? ` (${m.because})` : ''}; the restaurant doesn't list it`,
        source: 'enrichment',
        code: `MAY_CONTAIN_${m.allergen.toUpperCase()}`,
      });
    }
  }
  // 9. Jain doubts
  if (profile.diet === 'jain') {
    for (const j of family.jainConflicts) {
      if (j.confidence === 'high') {
        warn({
          rule: 'jain',
          reason: `Note: usually made with ${j.ingredient}, despite the restaurant's Jain label`,
          source: 'enrichment',
          code: `JAIN_DOUBT_${j.ingredient.toUpperCase().replace(/\s+/g, '_')}`,
        });
      }
    }
  }

  return { status: warningCodes.length ? 'WARN' : 'ALLOW', checks, warningCodes };
}
