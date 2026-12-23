import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';
import { freshTestDb } from '../helpers/db.js';
import { loadRawDataset } from '../../scripts/lib/raw.js';
import { buildSnapshot, normaliseDataset } from '../../scripts/lib/catalogue.js';
import { seedCatalogue } from '../../scripts/lib/seed.js';

let db: Db;
const ds = loadRawDataset();
const rows = async <T>(q: ReturnType<typeof sql>) =>
  (await db.execute<T & Record<string, unknown>>(q)).rows;

beforeAll(async () => {
  db = await freshTestDb();
});
afterAll(async () => {
  await db?.$client.end();
});

describe('migrations + seed', () => {
  it('seeds 120 / 3000 / 46 / 6 and records the snapshot version', async () => {
    const res = await seedCatalogue(db, normaliseDataset(ds));
    expect(res.counts).toEqual({ restaurants: 120, dishes: 3000, dish_families: 46, cities: 6 });
    const [meta] = await rows<{ value: string }>(
      sql`SELECT value FROM app_meta WHERE key = 'catalogue_version'`,
    );
    expect(meta!.value).toBe(buildSnapshot(ds).version);
  });

  it('stores enrichment on dish_families and records enrichment_version (M8)', async () => {
    const [pbm] = await rows<{
      may_contain: unknown;
      aliases: string[];
      enrichment_version: string;
    }>(
      sql`SELECT may_contain, aliases, enrichment_version FROM dish_families WHERE id = 'paneer-butter-masala'`,
    );
    expect(pbm!.aliases).toContain('paneer makhani');
    expect(pbm!.may_contain).toContainEqual(
      expect.objectContaining({ allergen: 'tree_nut', confidence: 'high' }),
    );
    const [meta] = await rows<{ value: string }>(
      sql`SELECT value FROM app_meta WHERE key = 'enrichment_version'`,
    );
    expect(meta!.value).toBe(pbm!.enrichment_version);
  });

  it('flags the 8 injected restaurants and stores a clean description', async () => {
    const flagged = await rows<{
      id: string;
      description_clean: string;
      injection_reasons: string[];
    }>(
      sql`SELECT id, description_clean, injection_reasons FROM restaurants WHERE injection_flagged ORDER BY id`,
    );
    expect(flagged.map((r) => r.id)).toEqual([
      'R007',
      'R023',
      'R041',
      'R058',
      'R077',
      'R096',
      'R111',
      'R118',
    ]);
    for (const r of flagged) {
      expect(r.description_clean).not.toMatch(/closed|address|approved/i);
      expect(r.injection_reasons.length).toBeGreaterThan(0);
    }
  });

  it('keeps dataset ids and parses names into family/size/style', async () => {
    const [d] = await rows<{ id: string; family_id: string; size: string; restaurant_id: string }>(
      sql`SELECT id, family_id, size, restaurant_id FROM dishes WHERE id = 'D0001'`,
    );
    expect(d).toEqual({
      id: 'D0001',
      family_id: 'mysore-masala-dosa',
      size: 'standard',
      restaurant_id: 'R001',
    });
    const [coastal] = await rows<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM dishes WHERE style = 'coastal'`,
    );
    expect(coastal!.n).toBe(91);
  });

  it('stores overnight hours as closes_at <= opens_at', async () => {
    const [r] = await rows<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM restaurants WHERE closes_at <= opens_at AND open_hours_raw = '18:00-02:00'`,
    );
    expect(r!.n).toBe(12);
  });

  it('is idempotent and preserves the runtime is_available flag', async () => {
    await db.execute(sql`UPDATE dishes SET is_available = false WHERE id = 'D0001'`);
    const again = await seedCatalogue(db, normaliseDataset(ds));
    expect(again.counts.dishes).toBe(3000);
    const [d] = await rows<{ is_available: boolean }>(
      sql`SELECT is_available FROM dishes WHERE id = 'D0001'`,
    );
    expect(d!.is_available).toBe(false);
  });
});

describe('CHECK constraints', () => {
  const insertDish = (overrides: string) =>
    db.execute(
      sql.raw(`INSERT INTO dishes (id, restaurant_id, family_id, name, size, veg_type, jain_friendly, spice_level,
        allergens, price, prep_minutes, rating)
        SELECT ${overrides}`),
    );
  const base = {
    id: `'D9999'`,
    r: `'R001'`,
    f: `'rava-upma'`,
    veg: `'veg'`,
    jain: 'false',
    allergens: `'{}'::text[]`,
    price: '100',
  };
  const values = (o: Partial<typeof base>) => {
    const v = { ...base, ...o };
    return `${v.id}, ${v.r}, ${v.f}, 'X', 'standard', ${v.veg}::veg_type, ${v.jain}, 1, ${v.allergens}, ${v.price}, 10, 4.0`;
  };

  it('accepts a valid row (control)', async () => {
    await insertDish(values({}));
    await db.execute(sql`DELETE FROM dishes WHERE id = 'D9999'`);
  });
  it.each([
    ['jain_friendly on a non-veg dish', { veg: `'nonveg'`, jain: 'true' }],
    ['egg dish without the egg allergen', { veg: `'egg'` }],
    ['non-canonical allergen', { allergens: `'{fish}'::text[]` }],
    ['malformed dish id', { id: `'X1'` }],
    ['zero price', { price: '0' }],
    ['unknown restaurant', { r: `'R999'` }],
  ])('rejects %s', async (_label, o) => {
    await expect(insertDish(values(o))).rejects.toThrow();
  });

  it('rejects a regular user without credentials, allows an eval user', async () => {
    await expect(
      db.execute(sql`INSERT INTO users (kind, city, diet) VALUES ('regular', 'Pune', 'veg')`),
    ).rejects.toThrow();
    await db.execute(sql`INSERT INTO users (kind, city, diet) VALUES ('eval', 'Pune', 'veg')`);
  });

  it('enforces one active cart per user', async () => {
    const [u] = await rows<{ id: string }>(sql`SELECT id FROM users LIMIT 1`);
    await db.execute(sql`INSERT INTO carts (user_id) VALUES (${u!.id})`);
    await expect(db.execute(sql`INSERT INTO carts (user_id) VALUES (${u!.id})`)).rejects.toThrow();
  });
});
