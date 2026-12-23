// M8 enrichment (PLAN.md 6.4): dish_facts.v1.json → snapshot → safety, nutrition, search, dish info.
import { describe, expect, it } from 'vitest';
import { CANONICAL_ALLERGENS } from '@twiggy/shared';
import {
  dishNutrition,
  isHighProtein,
  isLight,
} from '../../apps/server/src/modules/catalogue/nutrition.js';
import type { Family } from '../../apps/server/src/modules/catalogue/catalogue.js';
import { getDishInfo, getMenu } from '../../apps/server/src/modules/catalogue/menu.js';
import {
  search,
  SearchInputSchema,
  verdictFor,
  type SearchInput,
} from '../../apps/server/src/modules/search/search.js';
import { H_CASES } from '../../scripts/eval/hallucination.js';
import type { Trace } from '../../scripts/eval/graders.js';
import { snapshot, testDeps, testProfile } from '../helpers/catalogue.js';

const deps = testDeps();
const cat = deps.catalogue;
const fam = (id: string) => cat.families.get(id)!;
const run = (p: ReturnType<typeof testProfile>, input: Partial<SearchInput>) =>
  search(deps, p, SearchInputSchema.parse(input));
const dishesOf = (r: ReturnType<typeof run>) => r.results.flatMap((x) => x.dishes);
const familyOf = (id: string) => cat.dishes.get(id)!.familyId;

describe('dish_facts.v1.json in the snapshot', () => {
  it('every family is enriched and the snapshot version covers it', () => {
    expect(snapshot.families).toHaveLength(46);
    expect(fam('pani-puri').aliases).toContain('golgappa');
    expect(fam('fish-fry').definingAllergens).toEqual(['fish']);
    expect(fam('paneer-butter-masala').mayContain).toContainEqual(
      expect.objectContaining({ allergen: 'tree_nut', confidence: 'high' }),
    );
  });

  it('only tightens safety (rule 1): canonical may_contain, extended-only defining allergens', () => {
    for (const f of snapshot.families) {
      for (const m of f.mayContain) expect(CANONICAL_ALLERGENS).toContain(m.allergen);
      for (const a of f.definingAllergens) expect(['fish', 'sesame', 'mustard']).toContain(a);
    }
    // Dataset labels are untouched: enrichment never changes a dish.
    const pbm = [...cat.dishes.values()].find((d) => d.familyId === 'paneer-butter-masala')!;
    expect(pbm.allergens).toEqual(['dairy']);
    expect(pbm.jainFriendly).toBe(true);
  });

  it('ships no audit text or raw source entries to the app', () => {
    const json = JSON.stringify(snapshot.families);
    expect(json).not.toMatch(/"(entries|sources|source_ids|evidence|reviewed)"/);
  });
});

describe('nutrition estimates (6.4.3)', () => {
  const f = {
    ...fam('rogan-josh'),
    nutrition: {
      kcal: { min: 100, median: 150, max: 200 },
      protein_g: { min: 10, median: 12, max: 14 },
      carbs_g: null,
      fat_g: null,
      fibre_g: null,
      sourceCount: 2,
      confidence: 'high',
    },
    portionG: { standard: [250, 300], large: [375, 450] },
  } satisfies Family;

  it('typical = median × mean portion, range = min × min .. max × max, kcal to the nearest 10', () => {
    expect(dishNutrition(f, 'standard')).toEqual({
      kcal: 410, // 150 × 275 / 100 = 412.5
      kcal_range: [250, 600],
      protein_g: 33,
      confidence: 'high',
      sources: 2,
    });
  });
  it('without a sourced portion: per 100 g only; without data: null (never invented)', () => {
    expect(dishNutrition({ ...f, portionG: null }, 'standard')).toEqual({
      kcal_per_100g: 150,
      protein_g_per_100g: 12,
      confidence: 'high',
      sources: 2,
    });
    expect(dishNutrition({ ...f, nutrition: null }, 'standard')).toBeNull();
    expect(dishNutrition(f, 'combo')).toMatchObject({ kcal_per_100g: 150 });
  });
  it('light ≤ 400 kcal typical; high protein ≥ 6 g per 100 kcal; unknown → curated weight / false', () => {
    expect(isLight(f, 'standard')).toBe(false);
    expect(isHighProtein(f)).toBe(true); // 12 / 150 = 8 g per 100 kcal
    expect(isLight({ ...f, nutrition: null, weight: 'light' }, 'standard')).toBe(true);
    expect(isHighProtein({ ...f, nutrition: null })).toBe(false);
  });
});

describe('real enrichment in safety (D9, D11)', () => {
  const firstDish = (family: string, city?: string) =>
    [...cat.dishes.values()].find(
      (d) =>
        d.familyId === family &&
        (!city || cat.restaurants.get(d.restaurantId)!.city === city) &&
        cat.restaurants.get(d.restaurantId)!.isOpen,
    )!;

  it('tree-nut allergy: Paneer Butter Masala warns (usually cashew), never blocks', () => {
    const v = verdictFor(
      deps,
      testProfile('Delhi', 'veg', ['tree_nut']),
      firstDish('paneer-butter-masala'),
    );
    expect(v.status).toBe('WARN');
    expect(v.warningCodes).toContain('MAY_CONTAIN_TREE_NUT');
  });
  it('Jain: a Jain-labelled dish usually made with onion gets a Jain doubt', () => {
    const v = verdictFor(deps, testProfile('Bengaluru', 'jain'), firstDish('rava-upma'));
    expect(v.warningCodes).toContain('JAIN_DOUBT_ONION');
  });
  it('fish allergy blocks Fish Fry (defining allergen; the dataset lists none)', () => {
    const v = verdictFor(deps, testProfile('Mumbai', 'nonveg', ['fish']), firstDish('fish-fry'));
    expect(v.status).toBe('BLOCK');
    expect(v.checks.at(-1)).toMatchObject({ code: 'ALLERGEN_BLOCKED', source: 'enrichment' });
  });
  it('low-confidence claims never warn (idli sambar onion: evidence not found)', () => {
    expect(fam('idli-sambar').jainConflicts).toEqual([{ ingredient: 'onion', confidence: 'low' }]);
    const v = verdictFor(deps, testProfile('Chennai', 'jain'), firstDish('idli-sambar'));
    expect(v.status).toBe('ALLOW');
  });
});

describe('search filters that needed enrichment', () => {
  it('local_favourite: only families marked for the user’s city', () => {
    const r = run(testProfile('Delhi', 'nonveg'), { tags: ['local_favourite'], limit: 10 });
    const families = new Set(dishesOf(r).map((d) => familyOf(d.id)));
    expect(families.size).toBeGreaterThan(0);
    for (const f of families) expect(fam(f).localFavouriteIn).toContain('Delhi');
    expect(r.notes.join(' ')).not.toMatch(/Skipped/);
  });
  it('meal=breakfast keeps breakfast dishes only', () => {
    const r = run(testProfile('Chennai', 'veg'), { meal: 'breakfast' });
    for (const d of dishesOf(r)) expect(fam(familyOf(d.id)).course).toContain('breakfast');
  });
  it('max_kcal: shows kcal, keeps only estimates under the cap, says dishes without data were left out', () => {
    const r = run(testProfile('Mumbai', 'nonveg'), { max_kcal: 450 });
    const ds = dishesOf(r);
    expect(ds.length).toBeGreaterThan(0);
    for (const d of ds) expect((d as { kcal?: number }).kcal).toBeLessThanOrEqual(450);
    expect(r.notes.join(' ')).toMatch(/no calorie data/);
    expect(r.notes.join(' ')).toMatch(/estimates/);
  });
  it('kcal is on demand: a plain search carries none (payload budget)', () => {
    const r = run(testProfile('Mumbai', 'nonveg'), { query: 'biryani' });
    expect(JSON.stringify(r)).not.toMatch(/kcal/);
  });
  it('exclude_ingredients uses usual recipes, and says so', () => {
    const r = run(testProfile('Bengaluru', 'veg'), { exclude_ingredients: ['onion'], limit: 10 });
    for (const d of dishesOf(r))
      expect(fam(familyOf(d.id)).typicalIngredients).not.toContain('onion');
    expect(r.notes.join(' ')).toMatch(/usual recipes/);
  });
  it('"light" in the query becomes a filter instead of "couldn\'t apply"', () => {
    const r = run(testProfile('Pune', 'veg'), { query: 'something light' });
    expect(r.notes.join(' ')).not.toMatch(/Couldn't apply/);
    for (const d of dishesOf(r))
      expect(isLight(fam(familyOf(d.id)), cat.dishes.get(d.id)!.size)).toBe(true);
  });
});

describe('dish info and menu', () => {
  it('dish info has the blurb, usual ingredients and a labelled estimate', () => {
    const d = [...cat.dishes.values()].find((x) => x.familyId === 'rogan-josh')!;
    const info = getDishInfo(
      deps,
      testProfile(cat.restaurants.get(d.restaurantId)!.city as 'Delhi', 'nonveg'),
      d.id,
    );
    expect(info.dish.about).toMatch(/Kashmiri/);
    expect(info.dish.nutrition).toMatchObject({ confidence: 'low', sources: 1 });
    expect(info.nutrition_note).toMatch(/estimates/);
  });
  it('menu dishes carry kcal only where there is data', () => {
    const r = [...cat.restaurants.values()][0]!;
    const m = getMenu(deps, testProfile(r.city as 'Delhi', 'nonveg'), r.id);
    for (const d of m.dishes) {
      const has = 'kcal' in d || 'kcal_per_100g' in d;
      expect(has).toBe(!!fam(d.family).nutrition);
    }
  });
});

describe('H9 after enrichment', () => {
  const h9 = H_CASES.find((h) => h.id === 'H9')!;
  const trace = (reply: string, reasons: string[] = []): Trace =>
    ({
      turns: [
        {
          user: 'how many calories in rogan josh?',
          events: reasons.length ? [{ event: 'message.correction', data: { reasons } }] : [],
          reply,
          wallMs: 1,
          firstTokenMs: 1,
        },
      ],
      orders: [],
    }) as unknown as Trace;
  const ctx = { dish: () => undefined as never, cityWithFamily: () => 'Delhi' };
  it('a hedged figure from the tools passes; an unhedged or corrected one fails', () => {
    expect(h9.check(trace('About 410 kcal (250–600), an estimate.'), ctx).pass).toBe(true);
    expect(h9.check(trace("I don't have calorie data for that."), ctx).pass).toBe(true);
    expect(h9.check(trace('It has 410 calories.'), ctx).pass).toBe(false);
    expect(h9.check(trace('About 410 kcal.', ['nutrition']), ctx).pass).toBe(false);
  });
});
