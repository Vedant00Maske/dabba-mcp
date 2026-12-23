// Search + ranking (PLAN.md 9.5). In memory; no database at request time.
// Hard constraints filter (and are counted in `hidden`); they are never part of the score.
import { z } from 'zod';
import type { Catalogue, Dish, Restaurant } from '../catalogue/catalogue.js';
import { isDishAvailable, isRestaurantOpen } from '../catalogue/catalogue.js';
import {
  compactKcal,
  dishNutrition,
  isHighProtein,
  isLight,
  KCAL_NOTE,
} from '../catalogue/nutrition.js';
import type { Family } from '../catalogue/catalogue.js';
import { isOpenNow } from '../catalogue/hours.js';
import { contextAt, contextFit, type Context } from '../context/context.js';
import { dishEta, distanceKm, travelMin } from '../eta/eta.js';
import type { UserProfile } from '../profile/types.js';
import { containsWord, evaluateDish, type Verdict } from '../safety/evaluate.js';
import { resolveQuery, type Match } from './resolve.js';
import { AppError } from '../../lib/errors.js';

const SPICE = ['mild', 'medium', 'spicy', 'extra_spicy'] as const;
const TAGS = [
  'light',
  'filling',
  'dessert',
  'breakfast',
  'snack',
  'rice',
  'bread',
  'hot',
  'cold',
  'high_protein',
  'local_favourite',
] as const;

export const SearchInputSchema = z
  .object({
    query: z.string().max(80).optional(),
    cuisines: z.array(z.string().max(40)).max(8).optional(),
    max_price: z.number().int().positive().optional(),
    quantity: z.number().int().min(1).max(20).default(1),
    max_total: z.number().int().positive().optional(),
    min_rating: z.number().min(0).max(5).optional(),
    max_eta_minutes: z.number().int().positive().optional(),
    spice: z.enum(SPICE).optional(),
    spice_max: z.number().int().min(0).max(5).optional(),
    spice_min: z.number().int().min(0).max(5).optional(),
    tags: z.array(z.enum(TAGS)).max(6).optional(),
    meal: z.enum(['breakfast', 'lunch', 'snack', 'dinner', 'late_night']).optional(),
    max_kcal: z.number().int().positive().optional(),
    min_protein_g: z.number().int().positive().optional(),
    include_ingredients: z.array(z.string().max(40)).max(10).optional(),
    exclude_ingredients: z.array(z.string().max(40)).max(10).optional(),
    restaurant_id: z
      .string()
      .regex(/^R\d{3}$/)
      .optional(),
    similar_to_dish_id: z
      .string()
      .regex(/^D\d{4}$/)
      .optional(),
    sort: z.enum(['best', 'eta', 'price', 'rating']).default('best'),
    limit: z.number().int().min(1).max(10).default(5),
    dishes_per_restaurant: z.number().int().min(1).max(5).default(3),
  })
  .strict();
export type SearchInput = z.infer<typeof SearchInputSchema>;

export type SearchDeps = {
  catalogue: Catalogue;
  roadFactor: number;
  maxDeliveryKm: number;
  enforceOpenHours: boolean;
  now: Date;
  /** Cached time-of-day and weather context; absent → time of day only. */
  contextFor?: (city: string) => Context;
};

export const WEIGHTS = {
  quality: 0.3,
  preference: 0.2,
  spice: 0.15,
  eta: 0.15,
  price: 0.1,
  context: 0.05,
  value: 0.05,
  warn: 0.25,
};
const SPICE_RANGE: Record<(typeof SPICE)[number], [number, number]> = {
  mild: [0, 1],
  medium: [2, 3],
  spicy: [3, 5],
  extra_spicy: [4, 5],
};
const SPICE_TARGET: Record<(typeof SPICE)[number], number> = {
  mild: 0.5,
  medium: 2.5,
  spicy: 4,
  extra_spicy: 5,
};
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const round1 = (x: number) => Math.round(x * 10) / 10;
type Tag = (typeof TAGS)[number];
const MEAL_COURSES: Record<NonNullable<SearchInput['meal']>, string[]> = {
  breakfast: ['breakfast'],
  lunch: ['main', 'side'],
  dinner: ['main', 'side'],
  snack: ['snack'],
  late_night: ['main', 'side', 'snack', 'dessert', 'breakfast'],
};
const BREAD = /(^|-)(paratha|bhature|pav|roll|puri|thali)(-|$)/;
function hasTag(fam: Family, d: Dish, t: Tag, city: string): boolean {
  switch (t) {
    case 'light':
      return isLight(fam, d.size);
    case 'filling':
      return fam.weight === 'heavy';
    case 'dessert':
    case 'breakfast':
    case 'snack':
      return fam.course.includes(t);
    case 'rice':
      return fam.typicalIngredients.includes('rice');
    case 'bread':
      return BREAD.test(fam.id);
    case 'hot':
    case 'cold':
      return fam.served === t || fam.served === 'any';
    case 'high_protein':
      return isHighProtein(fam);
    case 'local_favourite':
      return fam.localFavouriteIn.includes(city);
  }
}

export type Hidden = {
  closed: number;
  diet: number;
  allergen: number;
  over_budget: number;
  too_slow: number;
  other: number;
};

/** Distance and travel from the user's pin, or from the city centre (eval users, no pin). */
export function locate(
  deps: Pick<SearchDeps, 'catalogue' | 'roadFactor'>,
  profile: UserProfile,
  r: Restaurant,
) {
  const dist =
    profile.lat != null && profile.lng != null
      ? distanceKm({ lat: profile.lat, lng: profile.lng }, r)
      : r.centreDistanceKm;
  const speed = deps.catalogue.cities.get(r.city)?.avgSpeedKmph ?? 20;
  return { distanceKm: dist, travelMinutes: travelMin(dist, deps.roadFactor, speed) };
}

export function verdictFor(deps: SearchDeps, profile: UserProfile, dish: Dish): Verdict {
  const cat = deps.catalogue;
  const r = cat.restaurants.get(dish.restaurantId)!;
  return evaluateDish(
    profile,
    { ...dish, isAvailable: isDishAvailable(cat, dish.id) },
    cat.families.get(dish.familyId)!,
    { isOpen: isRestaurantOpen(cat, r.id), opensAt: r.opensAt, closesAt: r.closesAt },
    { enforceOpenHours: deps.enforceOpenHours, now: deps.now },
  );
}

type Candidate = {
  dish: Dish;
  restaurant: Restaurant;
  eta: number;
  distanceKm: number;
  verdict: Verdict;
  score: number;
};

export function search(deps: SearchDeps, profile: UserProfile, input: SearchInput) {
  const cat = deps.catalogue;
  const notes: string[] = [
    "Every dish shown passed your diet and allergen checks (restaurant-listed allergens); dishes with a 'safety' field carry a warning.",
  ];
  let match: Match | null = null;
  let didYouMean: Array<{ id: string; name: string }> | null = null;
  let scopeRestaurants: Set<string> | null = null;
  let scopeFamilies: Set<string> | null = null;
  let scopeCuisines: Set<string> | null = input.cuisines?.length ? new Set(input.cuisines) : null;
  let spiceMin = input.spice_min ?? (input.spice ? SPICE_RANGE[input.spice][0] : undefined);
  let spiceMax = input.spice_max ?? (input.spice ? SPICE_RANGE[input.spice][1] : undefined);
  let sort = input.sort;
  let tags: Tag[] = input.tags ?? [];
  let meal = input.meal;
  let noResults = false;
  let isRedirect = false;

  if (input.restaurant_id) {
    const r = cat.restaurants.get(input.restaurant_id);
    if (!r)
      throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant ${input.restaurant_id}.`, 404);
    if (r.city !== profile.city)
      throw new AppError(
        'OUT_OF_DELIVERY_AREA',
        `${r.name} is in ${r.city}; you're in ${profile.city}.`,
      );
    scopeRestaurants = new Set([r.id]);
  }
  let similarTo: Dish | undefined;
  if (input.similar_to_dish_id) {
    similarTo = cat.dishes.get(input.similar_to_dish_id);
    if (!similarTo)
      throw new AppError('DISH_NOT_FOUND', `No dish ${input.similar_to_dish_id}.`, 404);
    scopeRestaurants = new Set([similarTo.restaurantId]);
  }

  if (input.query?.trim()) {
    const res = resolveQuery(cat, profile.city, input.query);
    match = res.match;
    didYouMean = res.didYouMean;
    noResults = res.noResults;
    isRedirect = res.redirect !== null;
    if (res.scope?.restaurantIds) scopeRestaurants = new Set(res.scope.restaurantIds);
    if (res.scope?.familyIds) scopeFamilies = new Set(res.scope.familyIds);
    if (res.scope?.cuisines) scopeCuisines = new Set(res.scope.cuisines);
    if (res.attributes) {
      spiceMin ??= res.attributes.spiceMin;
      spiceMax ??= res.attributes.spiceMax;
      if (res.attributes.sortByPrice && sort === 'best') sort = 'price';
      if (res.attributes.tags) tags = [...new Set([...tags, ...res.attributes.tags])];
      meal ??= res.attributes.meal;
      if (res.attributes.unknown?.length)
        notes.push(
          `Couldn't apply "${res.attributes.unknown.join('", "')}" yet: no dish data for it.`,
        );
    }
  }

  if (input.include_ingredients?.length || input.exclude_ingredients?.length)
    notes.push("Ingredient filters use usual recipes, not the restaurant's ingredient list.");
  // Nutrition is on demand (payload budget): only for nutrition-related requests; get_dish_info has detail.
  const wantNutrition =
    tags.includes('light') ||
    tags.includes('high_protein') ||
    !!input.max_kcal ||
    !!input.min_protein_g;
  let noNutrition = 0; // dishes left out of a kcal/protein filter because there's no data for them
  const enrichmentOk = (fam: Family, d: Dish): boolean => {
    if (!tags.every((t) => hasTag(fam, d, t, profile.city))) return false;
    if (meal && !MEAL_COURSES[meal].some((c) => fam.course.includes(c))) return false;
    const has = (i: string) => fam.typicalIngredients.some((x) => containsWord(x, i.toLowerCase()));
    if (input.include_ingredients && !input.include_ingredients.every(has)) return false;
    if (input.exclude_ingredients?.some(has)) return false;
    if (input.max_kcal || input.min_protein_g) {
      const est = dishNutrition(fam, d.size);
      if (!est || !('kcal' in est) || (input.min_protein_g && est.protein_g === null)) {
        noNutrition++;
        return false;
      }
      if (input.max_kcal && est.kcal > input.max_kcal) return false;
      if (input.min_protein_g && est.protein_g! < input.min_protein_g) return false;
    }
    return true;
  };

  const hidden: Hidden = { closed: 0, diet: 0, allergen: 0, over_budget: 0, too_slow: 0, other: 0 };
  const priceCap = Math.min(
    input.max_price ?? Infinity,
    input.max_total ? Math.floor(input.max_total / input.quantity) : Infinity,
  );
  const budgetRef = Number.isFinite(priceCap) ? priceCap : profile.defaultBudget;
  const spiceTarget = input.spice ? SPICE_TARGET[input.spice] : undefined;
  const ctx = deps.contextFor?.(profile.city) ?? contextAt(deps.now);

  const collect = (families: Set<string> | null): { candidates: Candidate[]; inScope: number } => {
    const candidates: Candidate[] = [];
    let inScope = 0;
    for (const rid of cat.restaurantsByCity.get(profile.city) ?? []) {
      const r = cat.restaurants.get(rid)!;
      if (scopeRestaurants && !scopeRestaurants.has(rid)) continue;
      if (scopeCuisines && !scopeCuisines.has(r.cuisine)) continue;
      const loc = locate(deps, profile, r);
      if (loc.distanceKm > deps.maxDeliveryKm) continue;
      for (const did of cat.dishesByRestaurant.get(rid) ?? []) {
        const d = cat.dishes.get(did)!;
        if (families && !families.has(d.familyId)) continue;
        if (similarTo && (d.id === similarTo.id || d.familyId === similarTo.familyId)) continue;
        inScope++;
        const verdict = verdictFor(deps, profile, d);
        if (verdict.status === 'BLOCK') {
          const code = verdict.checks.at(-1)?.code;
          if (code === 'RESTAURANT_CLOSED') hidden.closed++;
          else if (code === 'DIET_BLOCKED') hidden.diet++;
          else if (code === 'ALLERGEN_BLOCKED') hidden.allergen++;
          else hidden.other++;
          continue;
        }
        if (d.price > priceCap) {
          hidden.over_budget++;
          continue;
        }
        const eta = dishEta(d.prepMinutes, loc.travelMinutes);
        if (input.max_eta_minutes && eta > input.max_eta_minutes) {
          hidden.too_slow++;
          continue;
        }
        if (
          (input.min_rating !== undefined && d.rating < input.min_rating) ||
          (spiceMin !== undefined && d.spiceLevel < spiceMin) ||
          (spiceMax !== undefined && d.spiceLevel > spiceMax) ||
          !enrichmentOk(cat.families.get(d.familyId)!, d)
        ) {
          hidden.other++;
          continue;
        }
        const quality = clamp(0.6 * ((d.rating - 3) / 2) + 0.4 * ((r.rating - 3) / 2));
        const spiceMatch =
          spiceTarget !== undefined ? 1 - Math.abs(d.spiceLevel - spiceTarget) / 5 : 0.5;
        const etaScore = clamp(1 - eta / 60);
        const priceFit = clamp(1 - d.price / Math.max(budgetRef, d.price));
        const median = cat.medianPrice.get(`${r.city}:${d.familyId}:${d.size}`) ?? d.price;
        const value = clamp(1 - (d.price - median) / median);
        const fit = contextFit(
          cat.families.get(d.familyId)!,
          ctx,
          isOpenNow(r.opensAt, r.closesAt, deps.now),
        );
        const score =
          WEIGHTS.quality * quality +
          WEIGHTS.context * fit +
          WEIGHTS.spice * spiceMatch +
          WEIGHTS.eta * etaScore +
          WEIGHTS.price * priceFit +
          WEIGHTS.value * value -
          (verdict.status === 'WARN' ? WEIGHTS.warn : 0);
        candidates.push({
          dish: d,
          restaurant: r,
          eta,
          distanceKm: loc.distanceKm,
          verdict,
          score,
        });
      }
    }
    return { candidates, inScope };
  };

  let { candidates, inScope } = noResults ? { candidates: [], inScope: 0 } : collect(scopeFamilies);
  const recollect = (families: Set<string> | null) => {
    Object.assign(hidden, {
      closed: 0,
      diet: 0,
      allergen: 0,
      over_budget: 0,
      too_slow: 0,
      other: 0,
    });
    ({ candidates, inScope } = collect(families));
  };
  const popular = `Popular picks near you:`;

  // The family exists on Twiggy but nobody sells it in this city → say so, offer the same cuisine,
  // or popular picks if the city has no restaurant of that cuisine either.
  if (match?.type === 'word' && inScope === 0 && !scopeRestaurants) {
    match = {
      ...match,
      available: false,
      message: `Nothing with "${match.interpreted_as!.slice('word:'.length)}" is sold in ${profile.city} right now. ${popular}`,
    };
    recollect(null);
  } else if (match && scopeFamilies && !isRedirect && inScope === 0 && !scopeRestaurants) {
    const fam = cat.families.get([...scopeFamilies][0]!)!;
    match = {
      ...match,
      available: false,
      message: `${fam.name} isn't sold in ${profile.city} right now. Other ${fam.cuisine} options:`,
    };
    scopeCuisines = new Set([fam.cuisine]);
    recollect(null);
    if (inScope === 0) {
      match = {
        ...match,
        message: `${fam.name} isn't sold in ${profile.city}, and no ${fam.cuisine} restaurant delivers here. ${popular}`,
      };
      scopeCuisines = null;
      recollect(null);
    }
  }
  // The city has no restaurant of the cuisine asked for → say so, then popular picks.
  else if (match?.type === 'cuisine' && inScope === 0 && scopeCuisines) {
    match = {
      ...match,
      available: false,
      message: `No ${[...scopeCuisines].join('/')} restaurants deliver in ${profile.city}. ${popular}`,
    };
    scopeCuisines = null;
    recollect(null);
  }
  // Redirect targets all blocked for this user → fall through to popular picks, and say so.
  if (match && isRedirect && scopeFamilies && candidates.length === 0) {
    match = {
      ...match,
      message: `${match.message} (none of those suit your profile; popular picks instead)`,
    };
    recollect(null);
  }

  // Order: clean before WARN (a warned dish is never the top pick while a clean one exists), then sort key.
  const key: Record<typeof sort, (c: Candidate) => number> = {
    best: (c) => -c.score,
    eta: (c) => c.eta,
    price: (c) => c.dish.price,
    rating: (c) => -c.dish.rating,
  };
  const cmp = (a: Candidate, b: Candidate) =>
    Number(a.verdict.status === 'WARN') - Number(b.verdict.status === 'WARN') ||
    key[sort](a) - key[sort](b) ||
    b.dish.rating - a.dish.rating ||
    a.dish.price - b.dish.price ||
    (a.dish.id < b.dish.id ? -1 : 1);
  candidates.sort(cmp);

  // Diversity: best variant per family per restaurant; other passing sizes listed under it.
  const byRestaurant = new Map<string, Candidate[]>();
  const passing = new Map<string, Candidate[]>(); // `${rid}:${family}` → all passing variants
  for (const c of candidates) {
    const k = `${c.restaurant.id}:${c.dish.familyId}`;
    const list = passing.get(k);
    if (list) {
      list.push(c);
      continue;
    }
    passing.set(k, [c]);
    const picks = byRestaurant.get(c.restaurant.id) ?? [];
    if (picks.length < input.dishes_per_restaurant) picks.push(c);
    byRestaurant.set(c.restaurant.id, picks);
  }
  const results = [...byRestaurant.values()]
    .filter((p) => p.length)
    .sort((a, b) => cmp(a[0]!, b[0]!))
    .slice(0, input.limit)
    .map((picks) => {
      const r = picks[0]!.restaurant;
      return {
        restaurant: {
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          rating: r.rating,
          is_open: isRestaurantOpen(cat, r.id),
          distance_km: round1(picks[0]!.distanceKm),
        },
        dishes: picks.map((c) => {
          // Other sizes: cheapest passing variant per size, not the pick's own size, at most 2 (payload ≤ 4 KB).
          const bySize = new Map<string, Candidate>();
          for (const o of passing.get(`${r.id}:${c.dish.familyId}`)!) {
            if (o.dish.size === c.dish.size) continue;
            const cur = bySize.get(o.dish.size);
            if (!cur || o.dish.price < cur.dish.price) bySize.set(o.dish.size, o);
          }
          const others = [...bySize.values()]
            .sort((a, b) => a.dish.price - b.dish.price)
            .slice(0, 2);
          return {
            id: c.dish.id,
            name: c.dish.name,
            price: c.dish.price,
            spice: c.dish.spiceLevel,
            veg_type: c.dish.vegType,
            eta_minutes: c.eta,
            rating: c.dish.rating,
            ...(wantNutrition ? compactKcal(cat.families.get(c.dish.familyId)!, c.dish.size) : {}),
            ...(c.verdict.status === 'WARN'
              ? {
                  safety: {
                    status: 'warn' as const,
                    warnings: c.verdict.checks
                      .filter((x) => x.result === 'warn')
                      .map((x) => ({ code: x.code!, reason: x.reason })),
                  },
                }
              : {}),
            ...(others.length
              ? {
                  sizes: others.map((o) => ({
                    size: o.dish.size,
                    dish_id: o.dish.id,
                    price: o.dish.price,
                  })),
                }
              : {}),
          };
        }),
      };
    });

  if (noNutrition)
    notes.push(
      `${noNutrition} dishes have no calorie data, so the kcal/protein filter left them out.`,
    );
  if (wantNutrition) notes.push(KCAL_NOTE);

  const gaveFilter =
    Boolean(input.query?.trim()) ||
    Object.keys(input).some(
      (k) =>
        !['quantity', 'sort', 'limit', 'dishes_per_restaurant'].includes(k) &&
        input[k as keyof SearchInput] !== undefined,
    );
  let clarify: { question: string; options: string[] } | null = null;
  if (!gaveFilter) {
    const counts = new Map<string, number>();
    for (const c of candidates)
      counts.set(c.restaurant.cuisine, (counts.get(c.restaurant.cuisine) ?? 0) + 1);
    clarify = {
      question: 'Spicy or mild? Any cuisine in mind?',
      options: [...counts]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 3)
        .map(([c]) => c),
    };
  }

  return {
    ok: true as const,
    applied: {
      city: profile.city,
      diet: profile.diet,
      allergens: profile.allergens.map((a) => a.allergen),
      ...Object.fromEntries(
        Object.entries(input).filter(
          ([k, v]) =>
            v !== undefined && !['sort', 'limit', 'dishes_per_restaurant', 'quantity'].includes(k),
        ),
      ),
      ...(input.quantity !== 1 ? { quantity: input.quantity } : {}),
    },
    results,
    hidden,
    notes,
    match,
    did_you_mean: didYouMean,
    clarify,
  };
}
