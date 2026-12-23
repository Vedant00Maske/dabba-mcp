// Committed, reviewed enrichment inputs (data/enrichment). The redirect map is curated by hand (Appendix F);
// dish_facts.v1.json is built by scripts/enrich and reviewed before commit (PLAN.md 6.4).
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import {
  CANONICAL_ALLERGENS,
  DISH_SIZES,
  type SnapshotFamily,
  type SnapshotRedirect,
} from '@twiggy/shared';
import { REPO_ROOT } from './raw.js';

const RedirectFileSchema = z
  .object({
    version: z.string(),
    note: z.string().optional(),
    redirects: z.array(
      z
        .object({
          term: z.string().regex(/^[a-z ]{2,40}$/),
          synonyms: z.array(z.string().regex(/^[a-z ]{2,40}$/)),
          kind: z.enum(['nearest', 'category', 'unsupported']),
          target_family_ids: z.array(z.string()),
          message: z.string().min(1).max(200),
        })
        .strict(),
    ),
  })
  .strict();

export function loadRedirects(): SnapshotRedirect[] {
  const raw = JSON.parse(
    readFileSync(join(REPO_ROOT, 'data/enrichment/redirects.v1.json'), 'utf8'),
  );
  const res = RedirectFileSchema.safeParse(raw);
  if (!res.success) throw new Error(`redirects.v1.json: ${z.prettifyError(res.error)}`);
  return res.data.redirects
    .map((r) => ({
      term: r.term,
      synonyms: r.synonyms,
      kind: r.kind,
      targetFamilyIds: r.target_family_ids,
      message: r.message,
    }))
    .sort((a, b) => (a.term < b.term ? -1 : 1));
}

/** Problems with redirect targets or duplicate terms (empty = valid). */
export function checkRedirects(redirects: SnapshotRedirect[], familyIds: Set<string>): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of redirects) {
    for (const t of [r.term, ...r.synonyms]) {
      if (seen.has(t)) errors.push(`redirect term "${t}" appears twice`);
      seen.add(t);
    }
    for (const f of r.targetFamilyIds)
      if (!familyIds.has(f)) errors.push(`redirect "${r.term}" → unknown family ${f}`);
    if (r.kind === 'unsupported' && r.targetFamilyIds.length)
      errors.push(`unsupported redirect "${r.term}" must not suggest dishes`);
  }
  return errors;
}

// ── dish_facts.v1.json ──
const Range = z
  .object({ min: z.number().min(0), median: z.number().min(0), max: z.number().min(0) })
  .strict();
const Conf = z.enum(['high', 'low']);
const Label = z.string().regex(/^[A-Za-z][A-Za-z ,'-]{0,39}$/); // short curated labels only, no free text
const EXTENDED = ['fish', 'sesame', 'mustard'] as const; // D11: defining blocks only for these

const DishFactsSchema = z
  .object({
    version: z.string(),
    generated_at: z.string(),
    sources: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          url: z.string().url(),
          license: z.string(),
          retrieved_at: z.string(),
        })
        .strict(),
    ),
    families: z.array(
      z
        .object({
          id: z.string(),
          aliases: z.array(z.string().regex(/^[a-z ]{2,40}$/)),
          course: z.array(z.enum(['main', 'side', 'breakfast', 'snack', 'dessert'])).min(1),
          served: z.enum(['hot', 'cold', 'any']),
          weight: z.enum(['light', 'medium', 'heavy']),
          flavor: z.array(Label),
          region: Label.nullable(),
          local_favourite_in: z.array(z.string()),
          typical_ingredients: z.array(Label),
          may_contain: z.array(
            z
              .object({
                allergen: z.enum(CANONICAL_ALLERGENS),
                because: z.string().max(80).optional(),
                confidence: Conf,
                sources: z.array(z.string()),
              })
              .strict(),
          ),
          jain_conflicts: z.array(
            z
              .object({
                ingredient: Label,
                because: z.string().max(80).optional(),
                confidence: Conf,
                sources: z.array(z.string()),
              })
              .strict(),
          ),
          defining_allergens: z.array(z.enum(EXTENDED)),
          pairs_with: z.array(z.string()),
          nutrition_per_100g: z
            .object({
              kcal: Range.nullable(),
              protein_g: Range.nullable(),
              carbs_g: Range.nullable(),
              fat_g: Range.nullable(),
              fibre_g: Range.nullable(),
              source_ids: z.array(z.string()).min(1),
              source_count: z.number().int().min(1),
              confidence: Conf,
              entries: z.array(z.record(z.string(), z.unknown())).min(1), // audit trail; not shipped
            })
            .strict()
            .nullable(),
          portion_g: z
            .record(
              z.enum(DISH_SIZES),
              z.tuple([z.number().int().positive(), z.number().int().positive()]),
            )
            .nullable(),
          blurb: z.string().max(80).nullable(),
          image: z
            .object({
              path: z.string().regex(/^images\/[a-z0-9-]+\.(jpg|png|webp)$/),
              credit: z.string(),
              license: z.string(),
              source_url: z.string().url(),
            })
            .strict()
            .nullable(),
          reviewed: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();

export type FamilyFacts = Omit<SnapshotFamily, 'id' | 'name' | 'cuisine'>;
export type DishFacts = {
  version: string;
  families: Map<string, FamilyFacts>;
  unreviewed: string[];
};

/** Loads and checks dish_facts.v1.json against the catalogue's families and cities. */
export function loadDishFacts(familyIds: Set<string>, cities: Set<string>): DishFacts {
  const raw = JSON.parse(
    readFileSync(join(REPO_ROOT, 'data/enrichment/dish_facts.v1.json'), 'utf8'),
  );
  const res = DishFactsSchema.safeParse(raw);
  if (!res.success) throw new Error(`dish_facts.v1.json: ${z.prettifyError(res.error)}`);
  const sourceIds = new Set(res.data.sources.map((s) => s.id));
  const errors: string[] = [];
  const families = new Map<string, FamilyFacts>();
  for (const f of res.data.families) {
    if (!familyIds.has(f.id)) errors.push(`unknown family ${f.id}`);
    if (families.has(f.id)) errors.push(`family ${f.id} appears twice`);
    for (const p of f.pairs_with)
      if (!familyIds.has(p)) errors.push(`${f.id}: pairs_with unknown family ${p}`);
    for (const c of f.local_favourite_in)
      if (!cities.has(c)) errors.push(`${f.id}: unknown city ${c}`);
    const cited = [
      ...f.may_contain.flatMap((m) => m.sources),
      ...f.jain_conflicts.flatMap((j) => j.sources),
      ...(f.nutrition_per_100g?.source_ids ?? []),
    ];
    for (const s of cited) if (!sourceIds.has(s)) errors.push(`${f.id}: unknown source ${s}`);
    for (const c of [...f.may_contain, ...f.jain_conflicts])
      if (c.confidence === 'high' && !c.sources.length)
        errors.push(`${f.id}: high-confidence claim without a source`);
    const n = f.nutrition_per_100g;
    families.set(f.id, {
      aliases: f.aliases,
      course: f.course,
      served: f.served,
      weight: f.weight,
      flavor: f.flavor,
      region: f.region,
      localFavouriteIn: f.local_favourite_in,
      typicalIngredients: f.typical_ingredients,
      mayContain: f.may_contain.map(({ sources: _s, ...m }) => m),
      jainConflicts: f.jain_conflicts.map(({ ingredient, confidence }) => ({
        ingredient,
        confidence,
      })),
      definingAllergens: f.defining_allergens,
      pairsWith: f.pairs_with,
      nutrition: n && {
        kcal: n.kcal,
        protein_g: n.protein_g,
        carbs_g: n.carbs_g,
        fat_g: n.fat_g,
        fibre_g: n.fibre_g,
        sourceCount: n.source_count,
        confidence: n.confidence,
      },
      portionG: f.portion_g,
      blurb: f.blurb,
      // Served by the web app from /dishes (copied at catalogue:build).
      image: f.image && {
        url: `/dishes/${basename(f.image.path)}`,
        credit: f.image.credit,
        license: f.image.license,
        sourceUrl: f.image.source_url,
      },
    });
  }
  for (const id of familyIds)
    if (!families.has(id)) errors.push(`family ${id} missing from dish_facts`);
  if (errors.length) throw new Error(`Invalid dish_facts.v1.json: ${errors.join('; ')}`);
  return {
    version: res.data.version,
    families,
    unreviewed: res.data.families.filter((f) => !f.reviewed).map((f) => f.id),
  };
}
