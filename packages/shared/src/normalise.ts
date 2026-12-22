// Normalisation rules from PLAN.md 6.2. Pure functions; unknown inputs throw (fail loudly).
export const DISH_SIZES = ['standard', 'regular', 'large', 'combo', 'special'] as const;
export type DishSize = (typeof DISH_SIZES)[number];

const SIZE_SUFFIXES: Record<string, DishSize> = {
  Regular: 'regular',
  Large: 'large',
  Combo: 'combo',
  Special: 'special',
};
const STYLE_SUFFIXES: Record<string, string> = { Coastal: 'coastal' };

export type ParsedDishName = { family: string; size: DishSize; style: string | null };

/** "Fish Fry (Coastal) (Large)" → { family: "Fish Fry", size: "large", style: "coastal" } */
export function parseDishName(name: string): ParsedDishName {
  let rest = name.trim();
  let size: DishSize | null = null;
  let style: string | null = null;
  for (let m = rest.match(/\s*\(([^()]*)\)$/); m; m = rest.match(/\s*\(([^()]*)\)$/)) {
    const label = m[1]!.trim();
    if (label in SIZE_SUFFIXES && size === null) size = SIZE_SUFFIXES[label]!;
    else if (label in STYLE_SUFFIXES && style === null) style = STYLE_SUFFIXES[label]!;
    else throw new Error(`Unknown or repeated dish name suffix "(${label})" in "${name}"`);
    rest = rest.slice(0, m.index).trim();
  }
  if (!rest) throw new Error(`Empty dish family in "${name}"`);
  return { family: rest, size: size ?? 'standard', style };
}

/** "Paneer Butter Masala" → "paneer-butter-masala" */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export type ParsedHours = { opensAt: string; closesAt: string; overnight: boolean };

/** "18:00-02:00" → { opensAt: "18:00", closesAt: "02:00", overnight: true } */
export function parseOpenHours(raw: string): ParsedHours {
  const m = raw.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) throw new Error(`Bad open_hours "${raw}"`);
  const [oh, om, ch, cm] = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
  if (oh > 23 || ch > 23 || om > 59 || cm > 59) throw new Error(`Bad open_hours "${raw}"`);
  const opensAt = `${m[1]}:${m[2]}`;
  const closesAt = `${m[3]}:${m[4]}`;
  return { opensAt, closesAt, overnight: ch * 60 + cm <= oh * 60 + om };
}
