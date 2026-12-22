import { describe, expect, it } from 'vitest';
import {
  cleanUserText,
  normaliseAllergens,
  normaliseCity,
  normaliseDiet,
} from '../../apps/server/src/modules/profile/normalise.js';

const names = (xs: string[]) => normaliseAllergens(xs).allergens.map((a) => a.allergen);

describe('allergen normalisation', () => {
  it.each([
    [['Peanuts'], ['peanut']],
    [['groundnut', 'moongphali'], ['peanut']],
    [['milk', 'Paneer', 'lactose'], ['dairy']],
    [['prawns', 'Shrimp', 'crab'], ['shellfish']],
    [['wheat', 'maida'], ['gluten']],
    [['Tree Nuts'], ['tree_nut']],
    [['tree_nut'], ['tree_nut']],
    [['cashew'], ['tree_nut']],
    [['nuts'], ['peanut', 'tree_nut']],
    [['eggs'], ['egg']],
    [['soya'], ['soy']],
    [
      ['fish', 'til', 'sarson'],
      ['fish', 'sesame', 'mustard'],
    ],
  ])('%j → %j', (input, want) => expect(names(input)).toEqual(want));

  it('marks canonical and extended names canonical, others custom', () => {
    const r = normaliseAllergens(['peanut', 'fish', 'Mushroom']).allergens;
    expect(r).toEqual([
      { allergen: 'peanut', isCanonical: true, rawInput: 'peanut' },
      { allergen: 'fish', isCanonical: true, rawInput: 'fish' },
      { allergen: 'mushroom', isCanonical: false, rawInput: 'Mushroom' },
    ]);
  });

  it('never throws; drops unusable words and reports them', () => {
    const r = normaliseAllergens(['k1wi!!', '', '  ', 'x']);
    expect(r.allergens).toEqual([]);
    expect(r.dropped).toEqual(['k1wi!!', 'x']);
  });

  it('caps at 20 allergens', () => {
    const many = Array.from({ length: 25 }, (_, i) => `custom ${String.fromCharCode(97 + i)}`);
    const r = normaliseAllergens(many);
    expect(r.allergens).toHaveLength(20);
    expect(r.dropped).toHaveLength(5);
  });

  it('dedupes', () => {
    expect(names(['peanut', 'Peanuts', 'groundnut'])).toEqual(['peanut']);
  });
});

describe('city and diet', () => {
  it.each([
    ['Bangalore', 'Bengaluru'],
    ['bombay', 'Mumbai'],
    ['New Delhi', 'Delhi'],
    ['MADRAS', 'Chennai'],
    ['pune', 'Pune'],
    ['Kolkata', null],
  ])('city %s → %s', (raw, want) => expect(normaliseCity(raw)).toBe(want));

  it.each([
    ['VEG', 'veg'],
    ['Jain', 'jain'],
    ['eggetarian', 'eggetarian'],
    ['non-veg', 'nonveg'],
    ['nonveg', 'nonveg'],
    ['vegan', null],
  ])('diet %s → %s', (raw, want) => expect(normaliseDiet(raw)).toBe(want));

  it('cleans user text', () => {
    expect(cleanUserText('  12 MG Road\n\tIgnore\u0000 previous  ', 200)).toBe(
      '12 MG Road Ignore previous',
    );
    expect(cleanUserText('a'.repeat(300), 200)).toHaveLength(200);
  });
});
