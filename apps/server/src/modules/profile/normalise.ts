// Diet, city and allergen normalisation (PLAN.md 9.2, Appendix A). Pure functions.
import { CANONICAL_ALLERGENS, CITY_NAMES } from '@twiggy/shared';

export const DIETS = ['veg', 'eggetarian', 'jain', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];
export type City = (typeof CITY_NAMES)[number];

/** The dataset's 7 (hard block via dataset) + 3 extended (matched via enrichment, D11). */
export const EXTENDED_ALLERGENS = ['fish', 'sesame', 'mustard'] as const;
const CANONICAL = new Set<string>([...CANONICAL_ALLERGENS, ...EXTENDED_ALLERGENS]);
export const MAX_ALLERGENS = 20;

const SYNONYMS: Record<string, string[]> = {
  peanut: ['peanut', 'groundnut', 'moongphali', 'mungfali'],
  tree_nut: [
    'tree nut',
    'tree_nut',
    'treenut',
    'cashew',
    'kaju',
    'almond',
    'badam',
    'pistachio',
    'pista',
    'walnut',
    'akhrot',
  ],
  dairy: [
    'dairy',
    'milk',
    'lactose',
    'paneer',
    'cheese',
    'butter',
    'ghee',
    'curd',
    'yogurt',
    'yoghurt',
    'dahi',
    'cream',
  ],
  gluten: [
    'gluten',
    'wheat',
    'maida',
    'atta',
    'barley',
    'rye',
    'semolina',
    'suji',
    'sooji',
    'rava',
  ],
  soy: ['soy', 'soya', 'soybean', 'tofu', 'soy sauce'],
  egg: ['egg', 'anda'],
  shellfish: ['shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'crustacean', 'jhinga'],
  fish: ['fish', 'machli', 'machhli'],
  sesame: ['sesame', 'til'],
  mustard: ['mustard', 'sarson', 'rai'],
};
const LOOKUP = new Map<string, string[]>();
for (const [canonical, words] of Object.entries(SYNONYMS)) {
  for (const w of words) LOOKUP.set(w, [canonical]);
}
LOOKUP.set('nut', ['peanut', 'tree_nut']); // "nuts" fails safe: both

export type NormalisedAllergen = { allergen: string; isCanonical: boolean; rawInput: string };
export type AllergenResult = { allergens: NormalisedAllergen[]; dropped: string[] };

function cleanWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\p{Cc}/gu, '')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lookup(word: string): string[] | undefined {
  if (LOOKUP.has(word)) return LOOKUP.get(word);
  // Plural: drop trailing "s"/"es" only when the singular is known.
  if (word.endsWith('es') && LOOKUP.has(word.slice(0, -2))) return LOOKUP.get(word.slice(0, -2));
  if (word.endsWith('s') && LOOKUP.has(word.slice(0, -1))) return LOOKUP.get(word.slice(0, -1));
  return undefined;
}

/** Never throws: unknown words become custom allergens; unusable ones are dropped and reported. */
export function normaliseAllergens(inputs: readonly string[]): AllergenResult {
  const out = new Map<string, NormalisedAllergen>();
  const dropped: string[] = [];
  for (const raw of inputs) {
    const word = cleanWord(raw);
    const canonical = lookup(word);
    if (canonical) {
      for (const a of canonical)
        if (!out.has(a)) out.set(a, { allergen: a, isCanonical: true, rawInput: raw });
    } else if (/^[a-z ]{2,40}$/.test(word)) {
      if (!out.has(word)) out.set(word, { allergen: word, isCanonical: false, rawInput: raw });
    } else if (word) {
      dropped.push(raw);
    }
  }
  const allergens = [...out.values()];
  if (allergens.length > MAX_ALLERGENS) {
    dropped.push(...allergens.slice(MAX_ALLERGENS).map((a) => a.rawInput));
    allergens.length = MAX_ALLERGENS;
  }
  return { allergens, dropped };
}

export function isCanonicalAllergen(a: string): boolean {
  return CANONICAL.has(a);
}

const CITY_ALIASES: Record<string, City> = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  bombay: 'Mumbai',
  mumbai: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  madras: 'Chennai',
  chennai: 'Chennai',
  hyderabad: 'Hyderabad',
  pune: 'Pune',
};

/** Returns null for a city we can't serve (caller answers 400 with the supported list). */
export function normaliseCity(raw: string): City | null {
  return CITY_ALIASES[raw.toLowerCase().replace(/\s+/g, ' ').trim()] ?? null;
}

const DIET_ALIASES: Record<string, Diet> = {
  veg: 'veg',
  vegetarian: 'veg',
  eggetarian: 'eggetarian',
  jain: 'jain',
  nonveg: 'nonveg',
  'non veg': 'nonveg',
  'non-veg': 'nonveg',
  non_veg: 'nonveg',
};

export function normaliseDiet(raw: string): Diet | null {
  return DIET_ALIASES[raw.toLowerCase().replace(/\s+/g, ' ').trim()] ?? null;
}

/** For user-controlled free text (address, display name): strip control chars, collapse, limit. */
export function cleanUserText(raw: string, max: number): string {
  return raw
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
