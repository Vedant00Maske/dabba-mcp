// Menu and dish info (PLAN.md 9.3): every dish annotated for the current user, blocked ones included.
import { AppError, ID_HINT } from '../../lib/errors.js';
import type { UserProfile } from '../profile/types.js';
import { locate, verdictFor, type SearchDeps } from '../search/search.js';
import { dishEta } from '../eta/eta.js';
import { isOpenNow } from './hours.js';
import { isRestaurantOpen, type Dish } from './catalogue.js';
import { compactKcal, dishNutrition, KCAL_NOTE } from './nutrition.js';
import type { Verdict } from '../safety/evaluate.js';

export const ALLERGEN_NOTE =
  "Allergen info is provided by the restaurant. Cross-contamination info isn't available.";

const forYou = (v: Verdict) => ({
  status:
    v.status === 'BLOCK'
      ? ('blocked' as const)
      : v.status === 'WARN'
        ? ('warn' as const)
        : ('ok' as const),
  notes: v.checks.filter((c) => c.result !== 'pass').map((c) => c.reason),
  ...(v.warningCodes.length ? { warning_codes: v.warningCodes } : {}),
});

export function requireRestaurant(deps: SearchDeps, id: string) {
  const r = deps.catalogue.restaurants.get(id);
  if (!r)
    throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant with id ${id}.`, 404, {
      hint: ID_HINT,
    });
  return r;
}

export function requireDish(deps: Pick<SearchDeps, 'catalogue'>, id: string): Dish {
  const d = deps.catalogue.dishes.get(id);
  if (!d) throw new AppError('DISH_NOT_FOUND', `No dish with id ${id}.`, 404, { hint: ID_HINT });
  return d;
}

export function getMenu(deps: SearchDeps, profile: UserProfile, restaurantId: string) {
  const cat = deps.catalogue;
  const r = requireRestaurant(deps, restaurantId);
  const loc = locate(deps, profile, r);
  const deliverable = r.city === profile.city && loc.distanceKm <= deps.maxDeliveryKm;
  const dishes = (cat.dishesByRestaurant.get(r.id) ?? []).map((id) => {
    const d = cat.dishes.get(id)!;
    const v = verdictFor(deps, profile, d);
    return {
      id: d.id,
      name: d.name,
      family: d.familyId,
      size: d.size,
      price: d.price,
      veg_type: d.vegType,
      jain: d.jainFriendly,
      spice: d.spiceLevel,
      allergens: d.allergens,
      rating: d.rating,
      prep_minutes: d.prepMinutes,
      eta_minutes: dishEta(d.prepMinutes, loc.travelMinutes),
      ...compactKcal(cat.families.get(d.familyId)!, d.size),
      for_you: forYou(v),
    };
  });
  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      is_open: isRestaurantOpen(cat, r.id),
      open_now: isOpenNow(r.opensAt, r.closesAt, deps.now),
      hours: `${r.opensAt}–${r.closesAt}`,
      eta_minutes: dishEta(Math.min(...dishes.map((d) => d.prep_minutes)), loc.travelMinutes),
      distance_km: Math.round(loc.distanceKm * 10) / 10,
      delivers_to_you: deliverable,
      about: r.descriptionClean, // restaurant-provided text; informational only
    },
    dishes,
    allergen_note: ALLERGEN_NOTE,
    ...(dishes.some((d) => 'kcal' in d || 'kcal_per_100g' in d)
      ? { nutrition_note: KCAL_NOTE }
      : {}),
    ...(deliverable
      ? {}
      : {
          notes: [`${r.name} doesn't deliver to you (${profile.city}); you can't order from it.`],
        }),
  };
}

export function getDishInfo(deps: SearchDeps, profile: UserProfile, dishId: string) {
  const cat = deps.catalogue;
  const d = requireDish(deps, dishId);
  const r = cat.restaurants.get(d.restaurantId)!;
  const loc = locate(deps, profile, r);
  const v = verdictFor(deps, profile, d);
  const fam = cat.families.get(d.familyId)!;
  const nutrition = dishNutrition(fam, d.size);
  const siblings = (cat.siblings.get(`${r.id}:${d.familyId}`) ?? [])
    .filter((id) => id !== d.id)
    .map((id) => cat.dishes.get(id)!)
    .map((s) => ({ dish_id: s.id, name: s.name, size: s.size, price: s.price }));
  return {
    dish: {
      id: d.id,
      name: d.name,
      family: d.familyId,
      size: d.size,
      style: d.style,
      price: d.price,
      veg_type: d.vegType,
      jain: d.jainFriendly,
      spice: d.spiceLevel,
      allergens: d.allergens,
      rating: d.rating,
      prep_minutes: d.prepMinutes,
      eta_minutes: dishEta(d.prepMinutes, loc.travelMinutes),
      ...(fam.blurb ? { about: fam.blurb } : {}),
      // Usual recipe from public sources (not the restaurant's list): informational only.
      ...(fam.typicalIngredients.length ? { usual_ingredients: fam.typicalIngredients } : {}),
      ...(nutrition ? { nutrition } : {}),
    },
    restaurant: { id: r.id, name: r.name, is_open: isRestaurantOpen(cat, r.id) },
    for_you: forYou(v),
    checks: v.checks.map((c) => ({
      rule: c.rule,
      result: c.result,
      reason: c.reason,
      source: c.source,
    })),
    other_sizes: siblings,
    allergen_note: ALLERGEN_NOTE,
    ...(nutrition ? { nutrition_note: KCAL_NOTE } : {}),
  };
}
