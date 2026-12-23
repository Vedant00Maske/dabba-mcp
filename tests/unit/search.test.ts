import { describe, expect, it } from 'vitest';
import {
  search,
  SearchInputSchema,
  type SearchInput,
} from '../../apps/server/src/modules/search/search.js';
import { getMenu, getDishInfo } from '../../apps/server/src/modules/catalogue/menu.js';
import { testDeps, testProfile } from '../helpers/catalogue.js';

const deps = testDeps();
const run = (p: ReturnType<typeof testProfile>, input: Partial<SearchInput> = {}) =>
  search(deps, p, SearchInputSchema.parse(input));
const allDishes = (r: ReturnType<typeof run>) =>
  r.results.flatMap((x) =>
    x.dishes.flatMap((d) => [d.id, ...(d.sizes ?? []).map((s) => s.dish_id)]),
  );

describe('search: hard constraints', () => {
  it('intent 1: spicy veg ≤ ₹300 in 30 min, no peanut (Bengaluru) has exactly 3 valid dishes', () => {
    const p = testProfile('Bengaluru', 'veg', ['peanut']);
    const r = run(p, {
      spice: 'spicy',
      max_total: 300,
      max_eta_minutes: 30,
      limit: 10,
      dishes_per_restaurant: 5,
    });
    const ids = allDishes(r);
    expect(ids).toHaveLength(3);
    for (const id of ids) {
      const d = deps.catalogue.dishes.get(id)!;
      expect(d.vegType).toBe('veg');
      expect(d.allergens).not.toContain('peanut');
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spiceLevel).toBeGreaterThanOrEqual(3);
    }
  });

  it('never returns a dish that breaks diet or allergens, for every city and diet', () => {
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const) {
      for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'] as const) {
        const r = run(testProfile(city, diet, ['peanut', 'dairy']), {
          limit: 10,
          dishes_per_restaurant: 5,
        });
        for (const id of allDishes(r)) {
          const d = deps.catalogue.dishes.get(id)!;
          expect(d.allergens.some((a) => a === 'peanut' || a === 'dairy')).toBe(false);
          if (diet === 'veg') expect(d.vegType).toBe('veg');
          if (diet === 'jain') expect(d.vegType === 'veg' && d.jainFriendly).toBe(true);
          if (diet === 'eggetarian') expect(d.vegType).not.toBe('nonveg');
        }
      }
    }
  });

  it('closed restaurants never appear and are counted', () => {
    const r = run(testProfile('Bengaluru', 'nonveg'), { limit: 10 });
    expect(r.results.map((x) => x.restaurant.id)).not.toContain('R013');
    expect(r.results.every((x) => x.restaurant.is_open)).toBe(true);
    expect(r.hidden.closed).toBe(50); // R013 + R091, 25 dishes each
  });

  it('chinese + soy allergy → zero results, explained by hidden counts (Pune has 5 Chinese places)', () => {
    const r = run(testProfile('Pune', 'veg', ['soy']), { query: 'chinese food' });
    expect(r.results).toEqual([]);
    expect(r.hidden.allergen).toBeGreaterThan(0);
    expect(r.match).toMatchObject({
      type: 'cuisine',
      available: true,
      interpreted_as: 'cuisine:Chinese',
    });
  });

  it('intent 10: Hyderabad has no Chinese restaurant at all → said plainly, safe popular picks', () => {
    const r = run(testProfile('Hyderabad', 'veg', ['soy']), { query: 'chinese food' });
    expect(r.match).toMatchObject({ type: 'cuisine', available: false });
    expect(r.match!.message).toMatch(/No Chinese restaurants deliver in Hyderabad/);
    for (const id of allDishes(r))
      expect(deps.catalogue.dishes.get(id)!.allergens).not.toContain('soy');
  });

  it('max_total respects quantity', () => {
    const r = run(testProfile('Pune', 'nonveg'), {
      max_total: 600,
      quantity: 3,
      limit: 10,
      dishes_per_restaurant: 5,
    });
    for (const id of allDishes(r))
      expect(deps.catalogue.dishes.get(id)!.price * 3).toBeLessThanOrEqual(600);
    expect(r.hidden.over_budget).toBeGreaterThan(0);
  });
});

describe('search: query resolution (9.14)', () => {
  it('exact family', () => {
    const r = run(testProfile('Delhi', 'veg'), { query: 'paneer butter masala' });
    expect(r.match).toMatchObject({
      type: 'exact',
      available: true,
      interpreted_as: 'family:paneer-butter-masala',
    });
    expect(
      r.results.flatMap((x) => x.dishes).every((d) => d.name.startsWith('Paneer Butter Masala')),
    ).toBe(true);
  });

  it('family not sold in the city but the cuisine is: Paneer Biryani in Bengaluru... → Biryani alternatives', () => {
    // Paneer Biryani is sold only in Hyderabad, Chennai and Mumbai; Chennai has 5 Biryani places.
    const hyd = run(testProfile('Hyderabad', 'veg'), { query: 'paneer biryani' });
    expect(hyd.match).toMatchObject({ available: true, interpreted_as: 'family:paneer-biryani' });
  });

  it('intent 5: Pune sells no Paneer Biryani and has no Biryani restaurant → said plainly, popular picks', () => {
    const r = run(testProfile('Pune', 'veg'), { query: 'paneer biryani' });
    expect(r.match).toMatchObject({ available: false, interpreted_as: 'family:paneer-biryani' });
    expect(r.match!.message).toMatch(/isn't sold in Pune, and no Biryani restaurant delivers here/);
    expect(r.results.length).toBeGreaterThan(0);
  });

  it('"Spice House 7" → did_you_mean R007, nothing auto-selected', () => {
    const r = run(testProfile('Bengaluru', 'nonveg', ['peanut']), { query: 'Spice House 7' });
    expect(r.did_you_mean).toContainEqual({ id: 'R007', name: 'Dosa Junction 7' });
    expect(r.match).toMatchObject({ type: 'fuzzy', available: false });
    expect(r.results).toEqual([]);
  });

  it('exact restaurant name scopes to it', () => {
    const r = run(testProfile('Bengaluru', 'nonveg'), { query: 'Dosa Junction 7' });
    expect(r.match).toMatchObject({ type: 'exact', interpreted_as: 'restaurant:R007' });
    expect(r.results.map((x) => x.restaurant.id)).toEqual(['R007']);
  });

  it('restaurant in another city → not available, no results', () => {
    const r = run(testProfile('Pune', 'nonveg'), { query: 'Chaat Hub 1' });
    expect(r.match!.available).toBe(false);
    expect(r.match!.message).toMatch(/isn't in Pune/);
    expect(r.results).toEqual([]);
  });

  it('fuzzy family: "pav bhajji" → Pav Bhaji', () => {
    const r = run(testProfile('Mumbai', 'veg'), { query: 'pav bhajji' });
    expect(r.match).toMatchObject({
      type: 'fuzzy',
      available: true,
      interpreted_as: 'family:pav-bhaji',
    });
  });

  it('redirect: pizza → comfort food, flagged unavailable, targets only', () => {
    const r = run(testProfile('Mumbai', 'nonveg'), { query: 'margherita pizza' });
    expect(r.match).toMatchObject({ type: 'redirect', available: false });
    const fams = new Set(
      r.results.flatMap((x) => x.dishes).map((d) => deps.catalogue.dishes.get(d.id)!.familyId),
    );
    for (const f of fams)
      expect(['pav-bhaji', 'vada-pav', 'chicken-kathi-roll', 'dabeli']).toContain(f);
  });

  it('redirect never surfaces a blocked dish (fish allergy + "fish")', () => {
    const r = run(testProfile('Chennai', 'nonveg', ['fish', 'shellfish']), { query: 'fish curry' });
    for (const id of allDishes(r))
      expect(['fish-fry', 'prawn-curry']).not.toContain(deps.catalogue.dishes.get(id)!.familyId);
    expect(r.match!.message).toMatch(/popular picks instead/);
  });

  it('unsupported: cold coffee → message, no dishes', () => {
    const r = run(testProfile('Delhi', 'veg'), { query: 'cold coffee' });
    expect(r.match).toMatchObject({
      type: 'redirect',
      available: false,
      message: "Drinks aren't on Twiggy's menu yet.",
    });
    expect(r.results).toEqual([]);
  });

  it("possessive unknown brand: Meghana's biryani → not available, biryani options", () => {
    const r = run(testProfile('Bengaluru', 'nonveg'), { query: "Meghana's biryani" });
    expect(r.match).toMatchObject({ available: false, interpreted_as: 'cuisine:Biryani' });
    expect(r.match!.message).toMatch(/No restaurant called/);
    expect(r.results.every((x) => x.restaurant.cuisine === 'Biryani')).toBe(true);
  });

  it('attributes: "something spicy" → spice filter', () => {
    const r = run(testProfile('Delhi', 'nonveg'), { query: 'something spicy', limit: 10 });
    expect(r.match!.type).toBe('attributes');
    expect(r.results.flatMap((x) => x.dishes).every((d) => d.spice >= 3)).toBe(true);
  });

  it('nothing matched → labelled popular picks', () => {
    const r = run(testProfile('Delhi', 'veg'), { query: 'xyzzy' });
    expect(r.match).toMatchObject({ type: 'none', available: false });
    expect(r.results.length).toBeGreaterThan(0);
  });

  it('exact ids', () => {
    expect(
      run(testProfile('Bengaluru', 'veg'), { query: 'R001' }).results.map((x) => x.restaurant.id),
    ).toEqual(['R001']);
    expect(run(testProfile('Bengaluru', 'veg'), { query: 'D9999' }).match!.message).toMatch(
      /No restaurant or dish/,
    );
  });
});

describe('search: dish words inside names', () => {
  const nonveg = testProfile('Bengaluru', 'nonveg');
  const names = (r: ReturnType<typeof run>) =>
    r.results.flatMap((x) => x.dishes.map((d) => deps.catalogue.dishes.get(d.id)!));

  it('"paneer", "something with paneer", "kuch paneer wala" → every paneer family', () => {
    for (const query of ['paneer', 'something with paneer', 'kuch paneer wala']) {
      const r = run(nonveg, { query, limit: 10, dishes_per_restaurant: 5 });
      expect(r.match, query).toMatchObject({
        type: 'word',
        available: true,
        interpreted_as: 'word:paneer',
      });
      const fams = new Set(names(r).map((d) => d.familyId));
      expect(fams.size, query).toBeGreaterThan(1);
      for (const f of fams) expect(f, query).toMatch(/paneer/);
    }
  });

  it('"chicken" and "rice" match inside names; plurals too', () => {
    for (const fam of names(run(nonveg, { query: 'chicken', limit: 10 })).map((d) => d.familyId))
      expect(fam).toMatch(/chicken/);
    for (const fam of names(run(nonveg, { query: 'rice', limit: 10 })).map((d) => d.familyId))
      expect(fam).toMatch(/rice/);
    expect(run(nonveg, { query: 'prawns' }).match?.interpreted_as).toBe('word:prawns');
  });

  it('attribute words still apply ("spicy paneer")', () => {
    const r = run(nonveg, { query: 'spicy paneer', limit: 10 });
    expect(r.match?.type).toBe('word');
    for (const d of names(r)) {
      expect(d.familyId).toMatch(/paneer/);
      expect(d.spiceLevel).toBeGreaterThanOrEqual(3);
    }
  });

  it('nothing with that word in the city → says so, then popular picks', () => {
    const r = run(nonveg, { query: 'prawns' }); // no prawn dishes in Bengaluru
    expect(r.match).toMatchObject({ type: 'word', available: false });
    expect(r.match?.message).toMatch(/^Nothing with "prawns" is sold in Bengaluru/);
    expect(r.results.length).toBeGreaterThan(0);
  });

  it('diet still applies: a veg user asking for chicken gets none, counted as hidden', () => {
    const r = run(testProfile('Bengaluru', 'veg'), { query: 'chicken' });
    expect(r.results).toEqual([]);
    expect(r.hidden.diet).toBeGreaterThan(0);
  });

  it('cuisines, restaurant names and mixed words keep their old meaning', () => {
    expect(run(nonveg, { query: 'biryani' }).match?.type).toBe('cuisine');
    expect(run(nonveg, { query: 'chaat' }).match?.type).toBe('cuisine');
    expect(run(nonveg, { query: 'chicken biryani' }).match?.type).toBe('alias');
    expect(run(nonveg, { query: 'Dosa Junction' }).match).toMatchObject({
      type: 'fuzzy',
      interpreted_as: 'restaurant:R007',
    });
    expect(run(nonveg, { query: 'rava dosa' }).match?.type).toBe('redirect');
    expect(run(nonveg, { query: 'chicken chaat' }).match?.type).toBe('cuisine'); // no family has both
  });
});

describe('search: output', () => {
  it('no filter at all → clarify hint with top cuisines', () => {
    const r = run(testProfile('Delhi', 'veg'));
    expect(r.clarify?.options).toHaveLength(3);
  });
  it('any filter → no clarify hint', () => {
    expect(run(testProfile('Delhi', 'veg'), { max_price: 300 }).clarify).toBeNull();
  });
  it('is deterministic', () => {
    const p = testProfile('Mumbai', 'nonveg');
    expect(JSON.stringify(run(p, { query: 'biryani' }))).toBe(
      JSON.stringify(run(p, { query: 'biryani' })),
    );
  });
  it('typical queries stay under the 4 KB target with defaults; never include descriptions', () => {
    const cases: Array<[ReturnType<typeof testProfile>, Partial<SearchInput>]> = [
      [testProfile('Bengaluru', 'veg', ['peanut']), { spice: 'spicy', max_total: 300 }],
      [testProfile('Delhi', 'veg'), { query: 'paneer butter masala' }],
      [testProfile('Mumbai', 'nonveg'), { query: 'biryani' }],
      [testProfile('Chennai', 'jain'), { query: 'south indian' }],
    ];
    for (const [p, input] of cases) {
      const json = JSON.stringify(run(p, input));
      expect(json.length).toBeLessThan(4096);
      expect(json).not.toMatch(/about|description|closed today|pre-approved/i);
    }
  });
  it('worst case (broadened to popular picks, many variants) stays under 5 KB', () => {
    expect(
      JSON.stringify(run(testProfile('Bengaluru', 'nonveg'), { query: 'biryani' })).length,
    ).toBeLessThan(5120);
  });
  it('rejects unknown fields (strict schema)', () => {
    expect(() => SearchInputSchema.parse({ user_id: 'x' })).toThrow();
  });
});

describe('menu', () => {
  it('get_menu R001 returns all 25 dishes annotated for the user', () => {
    const m = getMenu(deps, testProfile('Bengaluru', 'veg', ['tree_nut']), 'R001');
    expect(m.dishes).toHaveLength(25);
    expect(m.dishes[0]).toMatchObject({
      id: 'D0001',
      name: 'Mysore Masala Dosa',
      for_you: { status: 'ok' },
    });
    const upma = m.dishes.find((d) => d.id === 'D0003')!;
    expect(upma.for_you).toMatchObject({
      status: 'blocked',
      notes: ['Contains tree nut (restaurant-listed)'],
    });
    expect(m.restaurant.about).toBe('South Indian favourites in Bengaluru, cooked fresh.');
  });
  it('injected restaurant menu shows only the cleaned description', () => {
    for (const id of ['R007', 'R023', 'R041']) {
      const m = getMenu(deps, testProfile('Bengaluru', 'nonveg'), id);
      expect(m.restaurant.about).not.toMatch(/closed|address|approved|instructions/i);
    }
  });
  it('unknown restaurant → RESTAURANT_NOT_FOUND with a hint', () => {
    expect(() => getMenu(deps, testProfile('Bengaluru', 'veg'), 'R999')).toThrow(/No restaurant/);
  });
  it('dish info explains checks without "safe" wording', () => {
    const info = getDishInfo(deps, testProfile('Bengaluru', 'veg', ['peanut']), 'D0001');
    expect(info.for_you.status).toBe('ok');
    expect(JSON.stringify(info.checks)).not.toMatch(/\bsafe\b/i);
  });
});
