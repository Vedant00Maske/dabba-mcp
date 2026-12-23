// Idempotent seed (PLAN.md 6.5 step 2): one transaction of upserts, then count verification.
import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import {
  appMeta,
  cities,
  dishes,
  dishFamilies,
  restaurants,
  searchRedirects,
  type Db,
} from '@twiggy/db';
import { snapshotFromNormalised, type NormalisedDataset } from './catalogue.js';

/** `SET col = excluded.col` for every column except the conflict target. */
function excludedSet<T extends PgTable>(table: T, skip: string[]): Record<string, SQL> {
  const cols = getTableColumns(table);
  return Object.fromEntries(
    Object.entries(cols)
      .filter(([key]) => !skip.includes(key))
      .map(([key, col]) => [key, sql.raw(`excluded."${col.name}"`)]),
  );
}

function chunks<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

export type SeedResult = { catalogueVersion: string; counts: Record<string, number> };

export async function seedCatalogue(db: Db, n: NormalisedDataset): Promise<SeedResult> {
  const catalogueVersion = snapshotFromNormalised(n).version;
  const fmtTime = (t: string) => `${t}:00`;

  const counts = await db.transaction(async (tx) => {
    await tx
      .insert(cities)
      .values(n.cities)
      .onConflictDoUpdate({ target: cities.name, set: excludedSet(cities, ['name']) });

    await tx
      .insert(dishFamilies)
      .values(
        n.families.map((f) => ({
          id: f.id,
          name: f.name,
          cuisine: f.cuisine,
          aliases: f.aliases,
          course: f.course,
          served: f.served,
          weight: f.weight,
          flavor: f.flavor,
          region: f.region,
          localFavouriteIn: f.localFavouriteIn,
          typicalIngredients: f.typicalIngredients,
          mayContain: f.mayContain,
          jainConflicts: f.jainConflicts,
          definingAllergens: f.definingAllergens,
          pairsWith: f.pairsWith,
          nutritionPer100g: f.nutrition,
          portionG: f.portionG,
          blurb: f.blurb,
          image: f.image,
          enrichmentVersion: n.enrichmentVersion,
        })),
      )
      .onConflictDoUpdate({ target: dishFamilies.id, set: excludedSet(dishFamilies, ['id']) });

    await tx
      .insert(restaurants)
      .values(
        n.restaurants.map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          descriptionRaw: r.descriptionRaw,
          descriptionClean: r.descriptionClean,
          injectionFlagged: r.injectionFlagged,
          injectionReasons: r.injectionReasons,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating.toFixed(1),
          openHoursRaw: r.openHoursRaw,
          opensAt: fmtTime(r.opensAt),
          closesAt: fmtTime(r.closesAt),
          isOpen: r.isOpen,
          priceBand: r.priceBand,
        })),
      )
      .onConflictDoUpdate({ target: restaurants.id, set: excludedSet(restaurants, ['id']) });

    for (const batch of chunks(n.dishes, 500)) {
      await tx
        .insert(dishes)
        .values(
          batch.map((d) => ({
            id: d.id,
            restaurantId: d.restaurantId,
            familyId: d.familyId,
            name: d.name,
            size: d.size,
            style: d.style,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
            spiceLevel: d.spiceLevel,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prepMinutes,
            rating: d.rating.toFixed(1),
          })),
        )
        // is_available is a runtime flag, not dataset data: a reseed must not reset it.
        .onConflictDoUpdate({ target: dishes.id, set: excludedSet(dishes, ['id', 'isAvailable']) });
    }

    // The redirect map is fully curated: replace it wholesale so removed terms disappear.
    await tx.delete(searchRedirects);
    await tx.insert(searchRedirects).values(
      n.redirects.map((r) => ({
        term: r.term,
        synonyms: r.synonyms,
        kind: r.kind,
        targetFamilyIds: r.targetFamilyIds,
        message: r.message,
      })),
    );

    const meta = [
      { key: 'dataset_sha256', value: n.datasetSha256 },
      { key: 'catalogue_version', value: catalogueVersion },
      { key: 'enrichment_version', value: n.enrichmentVersion },
    ];
    await tx
      .insert(appMeta)
      .values(meta)
      .onConflictDoUpdate({
        target: appMeta.key,
        set: { value: sql.raw('excluded."value"'), updatedAt: sql`now()` },
      });

    const count = async (table: string) =>
      Number(
        (await tx.execute<{ n: string }>(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))
          .rows[0]!.n,
      );
    const got = {
      restaurants: await count('restaurants'),
      dishes: await count('dishes'),
      dish_families: await count('dish_families'),
      cities: await count('cities'),
    };
    const want = { restaurants: 120, dishes: 3000, dish_families: 46, cities: 6 };
    for (const [k, v] of Object.entries(want)) {
      if (got[k as keyof typeof got] !== v)
        throw new Error(`Seed count check failed: ${k}=${got[k as keyof typeof got]}, want ${v}`);
    }
    return got;
  });

  return { catalogueVersion, counts };
}
