// Constraint ledger (PLAN.md 12.10 layer 7): the user's stated limits, extracted by code from each
// message (English + Hinglish). A newer statement replaces an older one of the same kind.
import { normaliseAllergens, type Diet } from '../modules/profile/normalise.js';

export type Constraints = {
  max_total?: number;
  quantity?: number;
  max_eta_minutes?: number;
  allergens?: string[];
  diet?: Diet;
  spice?: 'mild' | 'spicy';
};
export type ConstraintKey = keyof Constraints;

const NUM_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
};
const MIN = String.raw`(?:min|mins|minute|minutes|minat)\b`;
const RS = String.raw`(?:₹|rs\.?|inr|rupees?|rupaye)?`;

const BUDGET = [
  new RegExp(
    String.raw`\b(?:under|below|less than|max(?:imum)?|within|upto|up to|not more than|budget(?: of| is)?)\s*${RS}\s*(\d{2,5})\b(?!\s*${MIN})`,
    'i',
  ),
  new RegExp(
    String.raw`${RS}\s*(\d{2,5})\s*${RS}\s*(?:ke andar|ke andar hi|se kam|tak|ke neeche|ke niche)\b`,
    'i',
  ),
];
const TIME = [
  new RegExp(String.raw`\b(?:in|within|under|less than|max)\s*(\d{1,3})\s*${MIN}`, 'i'),
  new RegExp(String.raw`\b(\d{1,3})\s*${MIN}\s*(?:mein|me|main|ke andar|tak)\b`, 'i'),
];
const QTY = [
  /\bfor (two|three|four|five|six|\d)\b(?: (?:people|persons|of us))?/i,
  /\b(\d|ek|do|teen|char|chaar|paanch|one|two|three|four|five)\s*(?:plates?|people|persons|log|servings?)\b/i,
];
// "no X" only counts for known allergens (so "no rush" isn't one); the explicit forms accept custom terms.
const ALLERGEN_NO =
  /\b(?:no|avoid|zero)\s+([a-z ]{2,40}?)(?=$|[,.!?;]|\s+(?:please|pls|in|under|below|for|with|within|ke|se)\b)/gi;
const ALLERGEN_EXPLICIT =
  /\b(?:without|allergic to|allergy to|allergy from|bina)\s+([a-z ]{2,40}?)(?=$|[,.!?;]|\s+(?:please|pls|in|under|below|for|with|within|ke|se|ka|ki)\b)/gi;
const NOT_ALLERGENS = new Set([
  'meat',
  'non veg',
  'nonveg',
  'onion garlic',
  'spice',
  'spicy',
  'rush',
  'problem',
  'worries',
  'thanks',
  'idea',
  'preference',
  'chilli',
  'mirchi',
  'teekha',
  'oil',
]);
const DIET: Array<[RegExp, Diet]> = [
  [/\bjain\b/i, 'jain'],
  // Bare "veg" counts ("spicy veg under 300"), but never inside "non veg" / "non-veg".
  [/\b(?:vegetarian|shakahari)\b|(?<!non[ -]?)\bveg\b|\bno (?:meat|non ?veg)\b/i, 'veg'],
  [/\beggetarian\b/i, 'eggetarian'],
];
const SPICY = /\b(?:spicy|teekha|tikha|hot and spicy|extra spicy)\b/i;
const MILD = /\b(?:mild|less spicy|not spicy|non spicy|kam teekha|kam tikha|no spice)\b/i;

const num = (s: string) => NUM_WORDS[s.toLowerCase()] ?? Number(s);

/** Returns the updated ledger and which keys this message set. */
export function parseConstraints(
  text: string,
  prev: Constraints,
): { next: Constraints; changed: ConstraintKey[] } {
  const t = text.toLowerCase().replace(/(\d),(\d{3})/g, '$1$2');
  const next: Constraints = { ...prev };
  const changed: ConstraintKey[] = [];
  const set = <K extends ConstraintKey>(k: K, v: Constraints[K]) => {
    next[k] = v;
    changed.push(k);
  };

  for (const re of BUDGET) {
    const m = re.exec(t);
    if (m) {
      set('max_total', Number(m[1]));
      break;
    }
  }
  for (const re of TIME) {
    const m = re.exec(t);
    if (m && Number(m[1]) >= 5) {
      set('max_eta_minutes', Number(m[1]));
      break;
    }
  }
  for (const re of QTY) {
    const m = re.exec(t);
    if (m) {
      const q = num(m[1]!);
      if (q >= 1 && q <= 20) set('quantity', q);
      break;
    }
  }

  const found: string[] = [];
  for (const m of t.matchAll(ALLERGEN_NO)) {
    for (const a of normaliseAllergens(splitList(m[1]!)).allergens)
      if (a.isCanonical) found.push(a.allergen);
  }
  for (const m of t.matchAll(ALLERGEN_EXPLICIT)) {
    const words = splitList(m[1]!).filter((w) => !NOT_ALLERGENS.has(w));
    for (const a of normaliseAllergens(words).allergens)
      if (a.isCanonical || a.allergen.split(' ').length <= 2) found.push(a.allergen);
  }
  if (found.length) set('allergens', [...new Set([...(prev.allergens ?? []), ...found])]);

  for (const [re, diet] of DIET) {
    if (re.test(t)) {
      set('diet', diet);
      break;
    }
  }
  if (MILD.test(t)) set('spice', 'mild');
  else if (SPICY.test(t)) set('spice', 'spicy');

  return { next, changed };
}

function splitList(s: string): string[] {
  return s
    .split(/\s*(?:,|\band\b|\baur\b|\bor\b)\s*/)
    .map((w) => w.trim())
    .filter(Boolean);
}

const DIET_RANK: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 };
/** Between profile and chat, the stricter diet wins. */
export function stricterDiet(a: Diet, b: Diet | undefined): Diet {
  return b && DIET_RANK[b] > DIET_RANK[a] ? b : a;
}

/** Chips: "≤ ₹300 · ≤ 30 min · no peanut · veg". */
export function describeConstraints(c: Constraints): string {
  const parts: string[] = [];
  if (c.max_total) parts.push(`≤ ₹${c.max_total}${c.quantity ? ` for ${c.quantity}` : ''}`);
  else if (c.quantity) parts.push(`for ${c.quantity}`);
  if (c.max_eta_minutes) parts.push(`≤ ${c.max_eta_minutes} min`);
  for (const a of c.allergens ?? []) parts.push(`no ${a.replace('_', ' ')}`);
  if (c.diet) parts.push(c.diet);
  if (c.spice) parts.push(c.spice);
  return parts.join(' · ') || 'none';
}
