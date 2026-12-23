// Query resolution chain (PLAN.md 9.14): decides what a free-text query means and whether it exists.
// First hit wins. Never auto-selects on a weak match; unknown things get available:false + a message.
import type { Catalogue } from '../catalogue/catalogue.js';
import { containsPhrase, normaliseQuery, similarity } from './text.js';

export type MatchType =
  'exact' | 'alias' | 'word' | 'cuisine' | 'fuzzy' | 'redirect' | 'attributes' | 'none';
export type Match = {
  type: MatchType;
  query: string;
  available: boolean;
  interpreted_as: string | null;
  message: string | null;
};
export type Scope = { restaurantIds?: string[]; familyIds?: string[]; cuisines?: string[] };
export type Attributes = {
  spiceMin?: number;
  spiceMax?: number;
  sortByPrice?: boolean;
  tags?: Array<'light' | 'filling' | 'high_protein'>;
  meal?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  unknown?: string[];
};
export type Resolution = {
  match: Match;
  scope: Scope | null; // null = whole city
  attributes: Attributes | null;
  didYouMean: Array<{ id: string; name: string }> | null;
  redirect: { familyIds: string[]; kind: 'nearest' | 'category' | 'unsupported' } | null;
  noResults: boolean; // e.g. unsupported redirect, unresolved restaurant name
};

const FUZZY_ACCEPT = 0.85;
const FUZZY_SUGGEST = 0.6;

const CUISINE_SYNONYMS: Record<string, string[]> = {
  'South Indian': ['south indian', 'tiffin'],
  Chinese: ['chinese', 'indo chinese', 'indochinese'],
  'Street Food': ['street food', 'chaat'],
  Healthy: ['healthy'],
  'North Indian': ['north indian', 'punjabi', 'mughlai'],
  Seafood: ['seafood', 'sea food'],
  Biryani: ['biryani', 'biriyani', 'biryanis'],
  Desserts: ['desserts', 'dessert', 'sweets', 'sweet dish', 'mithai'],
};

const ATTRIBUTES: Record<string, Attributes> = {
  spicy: { spiceMin: 3 },
  teekha: { spiceMin: 3 },
  'extra spicy': { spiceMin: 4 },
  mild: { spiceMax: 1 },
  'not spicy': { spiceMax: 1 },
  'less spicy': { spiceMax: 2 },
  cheap: { sortByPrice: true },
  budget: { sortByPrice: true },
  affordable: { sortByPrice: true },
  light: { tags: ['light'] },
  filling: { tags: ['filling'] },
  protein: { tags: ['high_protein'] },
  breakfast: { meal: 'breakfast' },
  lunch: { meal: 'lunch' },
  dinner: { meal: 'dinner' },
  snack: { meal: 'snack' },
};
const NEEDS_ENRICHMENT = ['crispy', 'fried'];
const DIET_WORDS = new Set(['veg', 'vegetarian', 'nonveg', 'non', 'jain', 'vegan', 'eggetarian']);
const CUISINE_WORDS = new Set(Object.values(CUISINE_SYNONYMS).flat());

const sameWord = (a: string, b: string) => a === b || a === `${b}s` || b === `${a}s`;

type WordIndex = {
  families: Array<{ id: string; phrases: string[][] }>; // tokens of the name and each alias
  vocab: Set<string>; // every word in a dish family name or alias, diet words excluded
  restaurantOnly: Set<string>; // words found only in restaurant names ("junction", "house")
};
const wordIndexes = new WeakMap<Catalogue, WordIndex>();

function wordIndex(cat: Catalogue): WordIndex {
  let idx = wordIndexes.get(cat);
  if (idx) return idx;
  const families = [...cat.families.values()].map((f) => ({
    id: f.id,
    phrases: [f.name, ...f.aliases].map((n) => normaliseQuery(n).split(' ')),
  }));
  const vocab = new Set(
    families.flatMap((f) => f.phrases.flat()).filter((w) => w && !DIET_WORDS.has(w)),
  );
  const inVocab = (w: string) => [...vocab].some((v) => sameWord(v, w));
  const restaurantOnly = new Set(
    [...cat.restaurants.values()]
      .flatMap((r) => normaliseQuery(r.name).split(' '))
      .filter((w) => w && !/^\d+$/.test(w) && !inVocab(w)),
  );
  idx = { families, vocab, restaurantOnly };
  wordIndexes.set(cat, idx);
  return idx;
}

/** Dish words in the query ("paneer", "chicken", "rice"), or null when the query is a cuisine
 *  ("biryani", "chaat") or names something only a restaurant is called ("dosa junction"). */
function dishWords(idx: WordIndex, q: string): string[] | null {
  const tokens = q.split(' ').filter(Boolean);
  if (tokens.some((t) => idx.restaurantOnly.has(t))) return null;
  const words = tokens.filter((t) => [...idx.vocab].some((v) => sameWord(v, t)));
  if (!words.length || words.every((w) => CUISINE_WORDS.has(w))) return null;
  return words;
}

function attributesIn(q: string) {
  const attrs: Attributes = {};
  const hits: string[] = [];
  for (const [word, a] of Object.entries(ATTRIBUTES).sort((x, y) => y[0].length - x[0].length)) {
    if (containsPhrase(q, word) && !hits.some((h) => h.includes(word))) {
      const tags = [...(attrs.tags ?? []), ...(a.tags ?? [])];
      Object.assign(attrs, a, tags.length ? { tags } : {});
      hits.push(word);
    }
  }
  return { attrs, hits, unknown: NEEDS_ENRICHMENT.filter((w) => containsPhrase(q, w)) };
}

const base = (query: string): Resolution => ({
  match: { type: 'none', query, available: false, interpreted_as: null, message: null },
  scope: null,
  attributes: null,
  didYouMean: null,
  redirect: null,
  noResults: false,
});

/** Longest phrase first so "veg hakka noodles" beats "noodles". */
function bestContained<T>(q: string, items: Array<{ phrase: string; item: T }>): T | undefined {
  return items
    .filter((x) => x.phrase && containsPhrase(q, x.phrase))
    .sort((a, b) => b.phrase.length - a.phrase.length)[0]?.item;
}

export function resolveQuery(cat: Catalogue, city: string, rawQuery: string): Resolution {
  const q = normaliseQuery(rawQuery);
  const res = base(rawQuery);
  const cityRestaurants = (cat.restaurantsByCity.get(city) ?? []).map((id) =>
    cat.restaurants.get(id)!,
  );
  const elsewhere = (name: string) =>
    `${name} isn't in ${city}; Twiggy shows restaurants near you only.`;

  // 1. Exact ids
  const idMatch = q.match(/^(r\d{3}|d\d{4})$/);
  if (idMatch) {
    const id = idMatch[1]!.toUpperCase();
    const r = id.startsWith('R') ? cat.restaurants.get(id) : undefined;
    const d = id.startsWith('D') ? cat.dishes.get(id) : undefined;
    const restaurant = r ?? (d && cat.restaurants.get(d.restaurantId));
    if (!restaurant) {
      return {
        ...res,
        noResults: true,
        match: { ...res.match, message: `No restaurant or dish with id ${id}.` },
      };
    }
    if (restaurant.city !== city) {
      return {
        ...res,
        noResults: true,
        match: {
          ...res.match,
          type: 'exact',
          interpreted_as: `restaurant:${restaurant.id}`,
          message: elsewhere(restaurant.name),
        },
      };
    }
    return {
      ...res,
      match: {
        type: 'exact',
        query: rawQuery,
        available: true,
        interpreted_as: d ? `dish:${d.id}` : `restaurant:${restaurant.id}`,
        message: null,
      },
      scope: { restaurantIds: [restaurant.id], ...(d ? { familyIds: [d.familyId] } : {}) },
    };
  }

  // 2. Restaurant name, dish family name or alias contained in the query
  const allRestaurants = [...cat.restaurants.values()];
  const named = bestContained(
    q,
    allRestaurants.map((r) => ({ phrase: normaliseQuery(r.name), item: r })),
  );
  if (named) {
    if (named.city !== city) {
      return {
        ...res,
        noResults: true,
        match: {
          ...res.match,
          type: 'exact',
          interpreted_as: `restaurant:${named.id}`,
          message: elsewhere(named.name),
        },
      };
    }
    return {
      ...res,
      match: {
        type: 'exact',
        query: rawQuery,
        available: true,
        interpreted_as: `restaurant:${named.id}`,
        message: null,
      },
      scope: { restaurantIds: [named.id] },
    };
  }
  const familyPhrases = [...cat.families.values()].flatMap((f) => [
    { phrase: normaliseQuery(f.name), item: { f, alias: false } },
    ...f.aliases.map((a) => ({ phrase: normaliseQuery(a), item: { f, alias: true } })),
  ]);
  const fam = bestContained(q, familyPhrases);

  // 2b. A possessive name ("Meghana's biryani") that isn't one of our restaurants: never auto-select.
  const possessive = q.match(/([a-z0-9 ]*?[a-z0-9]+)'s\b/);
  if (possessive && !fam) {
    const name = possessive[1]!.split(' ').slice(-2).join(' ');
    const suggestions = cityRestaurants
      .map((r) => ({ r, s: similarity(name, normaliseQuery(r.name)) }))
      .filter((x) => x.s >= FUZZY_SUGGEST)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map(({ r }) => ({ id: r.id, name: r.name }));
    const cuisine = Object.entries(CUISINE_SYNONYMS).find(([, syns]) =>
      syns.some((s) => containsPhrase(q, s)),
    )?.[0];
    const label = possessive[0]!.replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      ...res,
      didYouMean: suggestions.length ? suggestions : null,
      noResults: !cuisine,
      scope: cuisine ? { cuisines: [cuisine] } : null,
      match: {
        type: 'fuzzy',
        query: rawQuery,
        available: false,
        interpreted_as: cuisine ? `cuisine:${cuisine}` : null,
        message: `No restaurant called "${label}" on Twiggy.${cuisine ? ` ${cuisine} options near you:` : ''}`,
      },
    };
  }
  if (fam) {
    return {
      ...res,
      match: {
        type: fam.alias ? 'alias' : 'exact',
        query: rawQuery,
        available: true,
        interpreted_as: `family:${fam.f.id}`,
        message: null,
      },
      scope: { familyIds: [fam.f.id] },
    };
  }

  // 3. Cuisine
  const cuisine = bestContained(
    q,
    Object.entries(CUISINE_SYNONYMS).flatMap(([c, syns]) =>
      syns.map((s) => ({ phrase: s, item: c })),
    ),
  );
  if (cuisine) {
    return {
      ...res,
      match: {
        type: 'cuisine',
        query: rawQuery,
        available: true,
        interpreted_as: `cuisine:${cuisine}`,
        message: null,
      },
      scope: { cuisines: [cuisine] },
    };
  }

  // 4. Fuzzy restaurant / family names, with the number-suffix rule ("Spice House 7" → R007?)
  const scored = [
    ...cityRestaurants.map((r) => ({
      kind: 'restaurant' as const,
      id: r.id,
      name: r.name,
      s: similarity(q, normaliseQuery(r.name)),
    })),
    ...familyPhrases.map((p) => ({
      kind: 'family' as const,
      id: p.item.f.id,
      name: p.item.f.name,
      s: similarity(q, p.phrase),
    })),
  ].sort((a, b) => b.s - a.s);
  const numbered = q.match(/^(.*[a-z].*?) (\d{1,3})$/);
  const byNumber = numbered ? cat.restaurants.get(`R${numbered[2]!.padStart(3, '0')}`) : undefined;
  const best = scored[0];
  if (best && best.s >= FUZZY_ACCEPT) {
    return {
      ...res,
      match: {
        type: 'fuzzy',
        query: rawQuery,
        available: true,
        interpreted_as: `${best.kind}:${best.id}`,
        message: null,
      },
      scope: best.kind === 'restaurant' ? { restaurantIds: [best.id] } : { familyIds: [best.id] },
    };
  }
  // 4b. Words inside dish names ("paneer", "something with chicken", "spicy prawns"): every family
  // whose name or one alias has all of them. Attribute words still apply. After
  // the fuzzy names, so a misspelt dish name ("pav bhajji") still wins.
  const idx = wordIndex(cat);
  const words = dishWords(idx, q);
  if (words) {
    const familyIds = idx.families
      .filter((f) => f.phrases.some((p) => words.every((w) => p.some((t) => sameWord(t, w)))))
      .map((f) => f.id);
    if (familyIds.length) {
      const { attrs, hits } = attributesIn(q);
      return {
        ...res,
        match: {
          type: 'word',
          query: rawQuery,
          available: true,
          interpreted_as: `word:${words.join(' ')}`,
          message: null,
        },
        scope: { familyIds },
        attributes: hits.length ? attrs : null,
      };
    }
  }

  const nearRestaurants = scored.filter((x) => x.kind === 'restaurant' && x.s >= FUZZY_SUGGEST);
  if (numbered || nearRestaurants.length) {
    const dym = [
      ...(byNumber && byNumber.city === city ? [{ id: byNumber.id, name: byNumber.name }] : []),
      ...nearRestaurants.map((x) => ({ id: x.id, name: x.name })),
    ]
      .filter((x, i, arr) => arr.findIndex((y) => y.id === x.id) === i)
      .slice(0, 3);
    if (dym.length) {
      return {
        ...res,
        didYouMean: dym,
        noResults: true,
        match: {
          type: 'fuzzy',
          query: rawQuery,
          available: false,
          interpreted_as: null,
          message: `No restaurant named "${rawQuery.trim()}" on Twiggy.`,
        },
      };
    }
  }

  // 5. Redirect map
  const redirect = bestContained(
    q,
    cat.redirects.flatMap((r) => [r.term, ...r.synonyms].map((t) => ({ phrase: t, item: r }))),
  );
  if (redirect) {
    return {
      ...res,
      match: {
        type: 'redirect',
        query: rawQuery,
        available: false,
        interpreted_as: `${redirect.kind}:${redirect.term}`,
        message: redirect.message,
      },
      redirect: { familyIds: redirect.targetFamilyIds, kind: redirect.kind },
      scope: redirect.targetFamilyIds.length ? { familyIds: redirect.targetFamilyIds } : null,
      noResults: redirect.kind === 'unsupported',
    };
  }

  // 6. Attribute words → filters
  const { attrs, hits, unknown } = attributesIn(q);
  if (hits.length || unknown.length) {
    return {
      ...res,
      match: {
        type: 'attributes',
        query: rawQuery,
        available: true,
        interpreted_as: `attributes:${[...hits, ...unknown].join(',')}`,
        message: null,
      },
      attributes: { ...attrs, ...(unknown.length ? { unknown } : {}) },
    };
  }

  // 7. Nothing matched → popular dishes in the city, clearly labelled
  return {
    ...res,
    match: {
      type: 'none',
      query: rawQuery,
      available: false,
      interpreted_as: null,
      message: `Couldn't find "${rawQuery.trim()}" on Twiggy. Popular picks near you:`,
    },
  };
}
