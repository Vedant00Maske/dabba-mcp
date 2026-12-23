// pnpm enrich:build: offline, no network. curation.ts + data/enrichment/.cache →
// dish_facts.v1.json (committed after review), REVIEW.md (what to check) and SOURCES.md (licences).
// Numbers come only from the matched source entries (PLAN.md 6.4.1 rule 2); nothing is invented.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CITY_NAMES, FAMILIES, INGREDIENT_SYNONYMS, type Evidence } from './curation.js';
import {
  DATASETS,
  ENRICH_DIR,
  readEntries,
  readImages,
  readManifest,
  readPortions,
  readWiki,
  wikiId,
  type Per100g,
} from './sources.js';

const NUTRIENTS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g'] as const;
/** PLAN.md 6.4.3 step 5: the written-down portion assumption for main courses. */
export const PLAN_PORTIONS: Record<string, [number, number]> = {
  standard: [250, 300],
  regular: [250, 300],
  large: [375, 450],
  combo: [400, 550],
  special: [300, 400],
};

const word = (pattern: string) => new RegExp(`(^|[^a-z])(${pattern})([^a-z]|$)`, 'i');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r1 = (x: number) => Math.round(x * 10) / 10;

const manifest = readManifest();
const entries = { fndds: readEntries('fndds'), cofid: readEntries('cofid') };
const portions = readPortions();
const images = new Map(readImages().map((i) => [i.family, i]));
const wikiCache = new Map<string, ReturnType<typeof readWiki>>();
const wiki = (title: string) => {
  if (!wikiCache.has(title)) wikiCache.set(title, readWiki(title));
  return wikiCache.get(title)!;
};
/** First sentence that matches, for the human reviewer only (never shipped to the app or an LLM). */
function snippet(text: string, re: RegExp): string | null {
  const s = text.split(/(?<=[.!?])\s+|\n+/).find((x) => re.test(x));
  return s ? s.trim().slice(0, 220) : null;
}
function checkEvidence(ev: Evidence) {
  const steps = ev.map((e) => {
    const re = word(e.pattern);
    return { ...e, quote: snippet(wiki(e.article).text, re) };
  });
  return { ok: steps.every((s) => s.quote), steps };
}

const usedArticles = new Set<string>();
const usedDatasets = new Set<keyof typeof DATASETS>();
const review: string[] = [];
const families = FAMILIES.map((f) => {
  const texts = f.articles.map((a) => wiki(a).text);
  f.articles.forEach((a) => usedArticles.add(a));
  const notes: string[] = [];

  const typical = f.typical_ingredients.filter((i) => {
    const re = word(INGREDIENT_SYNONYMS[i] ?? `${escape(i)}(e?s)?`);
    const ok = texts.some((t) => re.test(t));
    if (!ok)
      notes.push(
        `- typical ingredient **${i}** dropped: not found in ${f.articles.join(', ') || 'any source'}`,
      );
    return ok;
  });

  const claim = <K extends 'allergen' | 'ingredient'>(
    kind: K,
    c: { evidence: Evidence; because?: string } & Record<K, string>,
  ) => {
    const ev = checkEvidence(c.evidence);
    if (ev.ok) c.evidence.forEach((e) => usedArticles.add(e.article));
    notes.push(
      `- ${kind === 'allergen' ? 'may contain' : 'Jain doubt'} **${c[kind]}**: ${ev.ok ? 'high' : '**low (evidence not found, no warning)**'}`,
      ...ev.steps.map(
        (s) => `  - ${s.article} /${s.pattern}/: ${s.quote ? `"${s.quote}"` : 'not found'}`,
      ),
    );
    return {
      [kind]: c[kind],
      ...(c.because ? { because: c.because } : {}),
      confidence: ev.ok ? ('high' as const) : ('low' as const),
      sources: ev.ok ? c.evidence.map((e) => wikiId(e.article)) : [],
    };
  };
  const mayContain = f.may_contain.map((c) => claim('allergen', c));
  const jainConflicts = f.jain_conflicts.map((c) => claim('ingredient', c));

  const main = f.articles[0] ? wiki(f.articles[0]).text : '';
  const local = f.local_favourite_in.filter((city) => {
    const ok = word(CITY_NAMES[city]!).test(main);
    if (!ok) notes.push(`- local favourite **${city}** dropped: not named in ${f.articles[0]}`);
    return ok;
  });

  let nutrition = null;
  let portion: Record<string, [number, number]> | null = null;
  if (f.nutrition.length) {
    const rows = f.nutrition.map((m) => {
      const e = entries[m.src][m.id];
      if (!e) throw new Error(`${f.id}: ${m.src} entry ${m.id} not found`);
      usedDatasets.add(m.src);
      return { ...m, entry: e };
    });
    const stats = Object.fromEntries(
      NUTRIENTS.map((n) => {
        const xs = rows.map((r) => r.entry[n]).filter((x): x is number => x !== null);
        return [
          n,
          xs.length
            ? { min: r1(Math.min(...xs)), median: r1(median(xs)), max: r1(Math.max(...xs)) }
            : null,
        ];
      }),
    ) as Record<keyof Per100g, { min: number; median: number; max: number } | null>;
    const k = stats.kcal;
    // PLAN 6.4.3 step 4, plus: any "close" match means the numbers describe a variant → low.
    const high =
      rows.length >= 2 &&
      rows.every((r) => r.match === 'exact') &&
      !!k &&
      (k.max - k.min) / k.median <= 0.2;
    nutrition = {
      ...stats,
      source_ids: [...new Set(rows.map((r) => DATASETS[r.src].id))],
      source_count: rows.length,
      confidence: high ? ('high' as const) : ('low' as const),
      entries: rows.map((r) => ({
        source: DATASETS[r.src].id,
        id: r.id,
        name: r.entry.name,
        match: r.match,
        ...(r.note ? { note: r.note } : {}),
        kcal: r.entry.kcal,
        protein_g: r.entry.protein_g,
        carbs_g: r.entry.carbs_g,
        fat_g: r.entry.fat_g,
        fibre_g: r.entry.fibre_g,
      })),
    };
    notes.push(
      `- nutrition per 100 g (${nutrition.confidence}): kcal ${k ? `${k.min}–${k.max}, median ${k.median}` : 'n/a'}`,
      ...rows.map(
        (r) =>
          `  - ${DATASETS[r.src].id} ${r.id} "${r.entry.name}" (${r.match}${r.note ? `: ${r.note}` : ''}): ${r.entry.kcal} kcal, ${r.entry.protein_g} g protein`,
      ),
    );

    if (f.course.includes('main')) {
      portion = PLAN_PORTIONS;
      notes.push('- portion: PLAN 6.4.3 meal table (assumption)');
    } else {
      const q = rows
        .filter((r) => r.src === 'fndds')
        .flatMap((r) =>
          portions.filter((p) => p.fdc_id === r.id && p.description === 'Quantity not specified'),
        )[0];
      if (q) {
        // Sourced standard serving, scaled to the other sizes by the plan table's ratios.
        portion = Object.fromEntries(
          Object.entries(PLAN_PORTIONS).map(([size, [lo, hi]]) => [
            size,
            [Math.round((q.grams * lo) / 250), Math.round((q.grams * hi) / 300)],
          ]),
        );
        notes.push(
          `- portion: FNDDS ${q.fdc_id} typical serving ${q.grams} g, scaled by the plan ratios`,
        );
      } else notes.push('- portion: none sourced; shown per 100 g only');
    }
  }

  const img = images.get(f.id);
  notes.push(img ? `- image: ${img.file} (${img.license}, ${img.credit})` : '- image: none');
  review.push(`### ${f.id}\n\n${notes.join('\n')}\n`);

  return {
    id: f.id,
    aliases: f.aliases,
    course: f.course,
    served: f.served,
    weight: f.weight,
    flavor: f.flavor,
    region: f.region,
    local_favourite_in: local,
    typical_ingredients: typical,
    may_contain: mayContain,
    jain_conflicts: jainConflicts,
    defining_allergens: f.defining_allergens,
    pairs_with: f.pairs_with,
    nutrition_per_100g: nutrition,
    portion_g: portion,
    blurb: f.blurb,
    image: img
      ? { path: img.path, credit: img.credit, license: img.license, source_url: img.source_url }
      : null,
    reviewed: false,
  };
});

const sources = [
  ...[...usedDatasets].map((k) => ({ ...DATASETS[k], retrieved_at: manifest.retrieved_at })),
  ...[...usedArticles].sort().map((t) => ({
    id: wikiId(t),
    name: `Wikipedia: ${wiki(t).title} (revision ${wiki(t).revid})`,
    url: wiki(t).url,
    license: 'CC BY-SA 4.0',
    retrieved_at: manifest.retrieved_at,
  })),
];
const out = {
  version: '1.0.0',
  generated_at: manifest.retrieved_at,
  sources,
  families,
};
writeFileSync(join(ENRICH_DIR, 'dish_facts.v1.json'), `${JSON.stringify(out, null, 2)}\n`);

const count = (p: (f: (typeof families)[number]) => boolean) => families.filter(p).length;
writeFileSync(
  join(ENRICH_DIR, 'REVIEW.md'),
  `# dish_facts.v1.json review

Generated by \`pnpm enrich:build\` on ${manifest.retrieved_at} from \`scripts/enrich/curation.ts\`. Check each family, fix
\`curation.ts\` if something is wrong, rebuild, then set \`reviewed: true\` for the family in \`dish_facts.v1.json\`.

- Families: ${families.length}; with nutrition: ${count((f) => !!f.nutrition_per_100g)} (high confidence: ${count((f) => f.nutrition_per_100g?.confidence === 'high')}); with an image: ${count((f) => !!f.image)}.
- Warnings that will fire (high confidence): ${families.flatMap((f) => [...f.may_contain, ...f.jain_conflicts]).filter((c) => c.confidence === 'high').length}; downgraded for missing evidence: ${families.flatMap((f) => [...f.may_contain, ...f.jain_conflicts]).filter((c) => c.confidence === 'low').length}.
- Quotes below are from the cited articles, for checking only. They are not stored in \`dish_facts.v1.json\`.

${review.join('\n')}`,
);

writeFileSync(
  join(ENRICH_DIR, 'SOURCES.md'),
  `# Enrichment sources and licences

Generated by \`pnpm enrich:build\`. Retrieved ${manifest.retrieved_at}.

## Datasets

| Source | Used for | Licence |
|---|---|---|
| [${DATASETS.fndds.name}](${DATASETS.fndds.url}) | Nutrition per 100 g; typical serving weights for desserts and snacks | ${DATASETS.fndds.license} |
| [${DATASETS.cofid.name}](${DATASETS.cofid.url}) | Nutrition per 100 g | ${DATASETS.cofid.license}. Contains public sector information licensed under the Open Government Licence v3.0. |
| Wikipedia articles (listed in \`dish_facts.v1.json\` → \`sources\`, with revision ids) | Evidence for usual ingredients, "usually contains" warnings and Jain doubts | CC BY-SA 4.0. Only short labels are stored, no article text. |
| Wikimedia Commons lead images | Dish photos in \`images/\` | Per file: CC0, public domain, CC BY or CC BY-SA; author and licence in each family's \`image\` |

## Not used

- **INDB (Indian Nutrient Databank)**: the repository has no licence, and it is built on IFCT 2017 tables that must be requested from ICMR-NIN. Without a licence to redistribute, its values are not used (PLAN.md 6.4.1 rule 4).

## Method

- **Nutrition:** each family is matched by hand to source entries, marked \`exact\` (same dish) or \`close\` (a near variant, noted). Values are per 100 g as published; min, median and max are taken across the matched entries. Confidence is \`high\` only with two or more exact matches whose energy values are within 20% of the median; otherwise \`low\`. Families with no acceptable match have no nutrition.
- **Portions:** main courses use the PLAN.md 6.4.3 assumption (standard/regular 250–300 g, large 375–450 g, combo 400–550 g, special 300–400 g). Other dishes (breakfast items, snacks, sides, desserts) use the matched FNDDS typical serving ("Quantity not specified") scaled to other sizes by the same ratios. Without either, nutrition is shown per 100 g only.
- **Warnings:** a "usually contains" or Jain doubt is \`high\` (shown to users) only if every evidence step is found in the cited article; otherwise it is kept as \`low\` and never shown.
- **Images:** the cited article's lead image, only with an accepted licence, and only where the photo shows the dish (photos of a different or non-vegetarian variant are excluded).
`,
);
console.log(
  `dish_facts.v1.json: ${families.length} families, ${count((f) => !!f.nutrition_per_100g)} with nutrition, ${count((f) => !!f.image)} images. See data/enrichment/REVIEW.md.`,
);
