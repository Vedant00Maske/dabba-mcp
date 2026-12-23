// Per-dish nutrition estimates (PLAN.md 6.4.3 steps 6–8), from the family's sourced per-100 g range
// and the written-down portion assumption for the dish's size. Never invented: no data → null.
import type { DishSize } from '@twiggy/shared';
import type { Family } from './catalogue.js';

export type DishNutrition =
  | {
      /** Typical estimate and range for the dish's portion, kcal rounded to 10. */
      kcal: number;
      kcal_range: [number, number];
      protein_g: number | null;
      confidence: 'high' | 'low';
      sources: number;
    }
  | {
      /** No sourced portion for this dish: per 100 g only. */
      kcal_per_100g: number;
      protein_g_per_100g: number | null;
      confidence: 'high' | 'low';
      sources: number;
    };

const to10 = (x: number) => Math.round(x / 10) * 10;

export function dishNutrition(family: Family, size: DishSize): DishNutrition | null {
  const n = family.nutrition;
  if (!n?.kcal) return null;
  const portion = family.portionG?.[size];
  if (!portion) {
    return {
      kcal_per_100g: Math.round(n.kcal.median),
      protein_g_per_100g: n.protein_g ? Math.round(n.protein_g.median) : null,
      confidence: n.confidence,
      sources: n.sourceCount,
    };
  }
  const [lo, hi] = portion;
  const mid = (lo + hi) / 2;
  return {
    kcal: to10((n.kcal.median * mid) / 100),
    kcal_range: [to10((n.kcal.min * lo) / 100), to10((n.kcal.max * hi) / 100)],
    protein_g: n.protein_g ? Math.round((n.protein_g.median * mid) / 100) : null,
    confidence: n.confidence,
    sources: n.sourceCount,
  };
}

/** Product rule (not sourced data): at least 6 g protein per 100 kcal counts as high protein. */
export const HIGH_PROTEIN_G_PER_100_KCAL = 6;

export function isHighProtein(family: Family): boolean {
  const n = family.nutrition;
  if (!n?.kcal || !n.protein_g || n.kcal.median <= 0) return false;
  return (n.protein_g.median / n.kcal.median) * 100 >= HIGH_PROTEIN_G_PER_100_KCAL;
}

/** PLAN 6.4.3 step 8: light if the typical estimate is ≤ 400 kcal; without data, the curated weight. */
export function isLight(family: Family, size: DishSize): boolean {
  const est = dishNutrition(family, size);
  if (est && 'kcal' in est) return est.kcal <= 400;
  return family.weight === 'light';
}

export const KCAL_NOTE =
  'kcal: estimates from public food databases and typical portions, not restaurant data.';

/** Compact per-dish kcal for list outputs (payload budget): typical estimate, or per 100 g. */
export function compactKcal(family: Family, size: DishSize) {
  const n = dishNutrition(family, size);
  if (!n) return {};
  return 'kcal' in n ? { kcal: n.kcal } : { kcal_per_100g: n.kcal_per_100g };
}
