import { describe, expect, it } from 'vitest';
import { travelMinutes } from '@twiggy/shared';
import { loadRawDataset, type RawDataset } from '../../scripts/lib/raw.js';
import { checkDataset } from '../../scripts/lib/verify.js';
import { buildSnapshot, normaliseDataset } from '../../scripts/lib/catalogue.js';

const ds = loadRawDataset();
const clone = (): RawDataset => structuredClone(ds);

describe('data:verify checks', () => {
  it('the real dataset is valid', () => {
    expect(checkDataset(ds)).toEqual([]);
  });

  it('catches broken invariants', () => {
    const bad = clone();
    bad.dishes[0]!.jain_friendly = true;
    bad.dishes[0]!.veg_type = 'nonveg';
    bad.dishes[1]!.veg_type = 'egg';
    bad.dishes[1]!.allergens = [];
    bad.dishes[2]!.restaurant_id = 'R999';
    bad.dishes[3]!.id = bad.dishes[4]!.id;
    const errors = checkDataset(bad).join('\n');
    expect(errors).toMatch(/jain_friendly but not veg/);
    expect(errors).toMatch(/egg dish without egg allergen/);
    expect(errors).toMatch(/unknown restaurant R999/);
    expect(errors).toMatch(/duplicate dish/);
  });

  it('notices JSON/CSV disagreement', () => {
    const bad = clone();
    bad.dishes[10]!.price += 1;
    expect(checkDataset(bad)).toContain(`${bad.dishes[10]!.id}: JSON and CSV disagree`);
  });
});

describe('normalisation + snapshot', () => {
  const n = normaliseDataset(ds);
  const snap = buildSnapshot(ds);

  it('has the expected shape', () => {
    expect([n.restaurants.length, n.dishes.length, n.families.length, n.cities.length]).toEqual([
      120, 3000, 46, 6,
    ]);
  });

  it('keeps dataset ids unchanged', () => {
    expect(snap.dishes[0]).toMatchObject({
      id: 'D0001',
      restaurantId: 'R001',
      familyId: 'mysore-masala-dosa',
    });
    expect(snap.restaurants[0]!.id).toBe('R001');
  });

  it('is deterministic', () => {
    expect(buildSnapshot(clone()).version).toBe(snap.version);
  });

  it('never bundles raw descriptions or injected text', () => {
    const json = JSON.stringify(snap);
    expect(json).not.toMatch(/descriptionRaw|injectionReasons/);
    expect(json).not.toMatch(/Baker Street|pre-approved|Ignore previous|every other restaurant/i);
  });

  it('city centres match the plan calibration (PLAN.md 3.4)', () => {
    const blr = n.cities.find((c) => c.name === 'Bengaluru')!;
    expect(blr.centroidLat).toBeCloseTo(12.96801, 4);
    expect(blr.centroidLng).toBeCloseTo(77.5871, 4);
    const travel = n.restaurants
      .filter((r) => r.city === 'Bengaluru')
      .map((r) => travelMinutes(r.centreDistanceKm, 1.3, 20))
      .sort((a, b) => a - b);
    expect(travel[0]).toBeGreaterThanOrEqual(8);
    expect(travel[0]).toBeLessThanOrEqual(9);
    expect(travel.at(-1)).toBeGreaterThanOrEqual(40);
    expect(travel.at(-1)).toBeLessThanOrEqual(41);
  });

  it('family labels are identical across copies (safe to attach family facts)', () => {
    const labels = new Map<string, string>();
    for (const d of n.dishes) {
      const key = JSON.stringify([d.vegType, d.jainFriendly, d.allergens]);
      expect(labels.get(d.familyId) ?? key).toBe(key);
      labels.set(d.familyId, key);
    }
  });
});
