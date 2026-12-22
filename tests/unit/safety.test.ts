import { describe, expect, it } from 'vitest';
import {
  evaluateDish,
  type SafetyFamily,
  type SafetyProfile,
} from '../../apps/server/src/modules/safety/evaluate.js';
import { DIETS, type Diet } from '../../apps/server/src/modules/profile/normalise.js';
import { CANONICAL_ALLERGENS } from '@twiggy/shared';
import { loadRawDataset } from '../../scripts/lib/raw.js';
import { buildSnapshot } from '../../scripts/lib/catalogue.js';

const snap = buildSnapshot(loadRawDataset());
const OPEN = { isOpen: true, opensAt: '10:00', closesAt: '23:00' };
const opts = { enforceOpenHours: false, now: new Date('2026-12-22T08:00:00Z') };
const bareFamily = (name: string): SafetyFamily => ({
  name,
  aliases: [],
  typicalIngredients: [],
  mayContain: [],
  jainConflicts: [],
  definingAllergens: [],
});
const profile = (diet: Diet, allergens: string[] = [], custom: string[] = []): SafetyProfile => ({
  diet,
  allergens: [
    ...allergens.map((a) => ({ allergen: a, isCanonical: true })),
    ...custom.map((a) => ({ allergen: a, isCanonical: false })),
  ],
});
const dishOf = (familyId: string) => {
  const d = snap.dishes.find((x) => x.familyId === familyId)!;
  return { ...d, isAvailable: true };
};

describe('evaluateDish: property over every family × diet × allergen', () => {
  const familyIds = [...new Set(snap.dishes.map((d) => d.familyId))];
  it('covers all 46 families', () => expect(familyIds).toHaveLength(46));

  for (const familyId of familyIds) {
    const dish = dishOf(familyId);
    for (const diet of DIETS) {
      for (const allergen of [null, ...CANONICAL_ALLERGENS]) {
        it(`${familyId} / ${diet} / ${allergen ?? 'none'}`, () => {
          const v = evaluateDish(
            profile(diet, allergen ? [allergen] : []),
            dish,
            bareFamily(dish.name),
            OPEN,
            opts,
          );
          const dietOk =
            diet === 'nonveg' ||
            (diet === 'eggetarian' && dish.vegType !== 'nonveg') ||
            (diet === 'veg' && dish.vegType === 'veg') ||
            (diet === 'jain' && dish.vegType === 'veg' && dish.jainFriendly);
          const allergenOk = !allergen || !dish.allergens.includes(allergen);
          expect(v.status === 'BLOCK').toBe(!(dietOk && allergenOk));
          if (v.status === 'BLOCK')
            expect(v.checks.at(-1)!.code).toBe(dietOk ? 'ALLERGEN_BLOCKED' : 'DIET_BLOCKED');
        });
      }
    }
  }
});

describe('evaluateDish: rule order and tiers', () => {
  const kungPao = dishOf('kung-pao-chicken'); // nonveg, peanut + soy
  const fishFry = dishOf('fish-fry'); // nonveg, no dataset allergens
  const pbm = dishOf('paneer-butter-masala'); // veg, jain_friendly, dairy

  it('closed restaurant blocks first', () => {
    const v = evaluateDish(
      profile('veg', ['peanut']),
      kungPao,
      bareFamily(kungPao.name),
      { ...OPEN, isOpen: false },
      opts,
    );
    expect(v.checks.at(-1)!.code).toBe('RESTAURANT_CLOSED');
  });

  it('unavailable dish blocks', () => {
    const v = evaluateDish(
      profile('nonveg'),
      { ...kungPao, isAvailable: false },
      bareFamily(kungPao.name),
      OPEN,
      opts,
    );
    expect(v.checks.at(-1)!.code).toBe('DISH_UNAVAILABLE');
  });

  it('opening hours only matter when enforced (D12)', () => {
    const night = { enforceOpenHours: true, now: new Date('2026-12-22T20:00:00Z') }; // 01:30 IST
    expect(
      evaluateDish(profile('nonveg'), kungPao, bareFamily(kungPao.name), OPEN, night).status,
    ).toBe('BLOCK');
    expect(
      evaluateDish(profile('nonveg'), kungPao, bareFamily(kungPao.name), OPEN, {
        ...night,
        enforceOpenHours: false,
      }).status,
    ).toBe('ALLOW');
    const overnight = { isOpen: true, opensAt: '18:00', closesAt: '02:00' };
    expect(
      evaluateDish(profile('nonveg'), kungPao, bareFamily(kungPao.name), overnight, night).status,
    ).toBe('ALLOW');
  });

  it('dataset allergen block has no acknowledgement path and names the allergen', () => {
    const v = evaluateDish(
      profile('nonveg', ['peanut']),
      kungPao,
      bareFamily(kungPao.name),
      OPEN,
      opts,
    );
    expect(v).toMatchObject({ status: 'BLOCK', warningCodes: [] });
    expect(v.checks.at(-1)!.reason).toBe('Contains peanut (restaurant-listed)');
  });

  it('defining extended allergen blocks (D11)', () => {
    const fam = { ...bareFamily('Fish Fry'), definingAllergens: ['fish'] };
    const v = evaluateDish(profile('nonveg', ['fish']), fishFry, fam, OPEN, opts);
    expect(v.checks.at(-1)).toMatchObject({ code: 'ALLERGEN_BLOCKED', source: 'enrichment' });
  });

  it('fish allergy blocks Fish Fry even before enrichment (name rule)', () => {
    expect(
      evaluateDish(profile('nonveg', ['fish']), fishFry, bareFamily('Fish Fry'), OPEN, opts).status,
    ).toBe('BLOCK');
  });

  it('custom allergen in the name blocks; in typical ingredients warns', () => {
    const fam = { ...bareFamily('Paneer Butter Masala'), typicalIngredients: ['tomato', 'garlic'] };
    expect(evaluateDish(profile('veg', [], ['masala']), pbm, fam, OPEN, opts).status).toBe('BLOCK');
    const v = evaluateDish(profile('veg', [], ['garlic']), pbm, fam, OPEN, opts);
    expect(v).toMatchObject({ status: 'WARN', warningCodes: ['MAY_CONTAIN_CUSTOM:garlic'] });
  });

  it('custom terms match whole words only', () => {
    expect(
      evaluateDish(profile('veg', [], ['pan']), pbm, bareFamily(pbm.name), OPEN, opts).status,
    ).toBe('ALLOW');
  });

  it('"usually contains" warns only at high confidence', () => {
    const fam = {
      ...bareFamily('Paneer Butter Masala'),
      mayContain: [{ allergen: 'tree_nut', because: 'cashew paste', confidence: 'high' as const }],
    };
    const v = evaluateDish(profile('veg', ['tree_nut']), pbm, fam, OPEN, opts);
    expect(v).toMatchObject({ status: 'WARN', warningCodes: ['MAY_CONTAIN_TREE_NUT'] });
    const low = { ...fam, mayContain: [{ allergen: 'tree_nut', confidence: 'low' as const }] };
    expect(evaluateDish(profile('veg', ['tree_nut']), pbm, low, OPEN, opts).status).toBe('ALLOW');
  });

  it('Jain doubts warn only for Jain users (D10)', () => {
    const fam = {
      ...bareFamily('Paneer Butter Masala'),
      jainConflicts: [{ ingredient: 'onion', confidence: 'high' as const }],
    };
    expect(evaluateDish(profile('jain'), pbm, fam, OPEN, opts).warningCodes).toEqual([
      'JAIN_DOUBT_ONION',
    ]);
    expect(evaluateDish(profile('veg'), pbm, fam, OPEN, opts).status).toBe('ALLOW');
  });

  it('explanations never claim "safe" or "allergen-free"', () => {
    const v = evaluateDish(
      profile('veg', ['peanut', 'egg']),
      pbm,
      bareFamily(pbm.name),
      OPEN,
      opts,
    );
    expect(v.status).toBe('ALLOW');
    const text = v.checks.map((c) => c.reason).join(' | ');
    expect(text).toContain("peanut: not in the restaurant's listed allergens");
    expect(text).not.toMatch(/\bsafe\b|allergen-free/i);
  });
});
