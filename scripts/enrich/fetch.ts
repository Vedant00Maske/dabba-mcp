// pnpm enrich:fetch: the only enrichment step that uses the network (PLAN.md 6.4).
// Downloads the nutrition datasets, the cited Wikipedia articles and licensed lead images into
// data/enrichment/.cache (git-ignored) and data/enrichment/images (committed, credited).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { FAMILIES } from './curation.js';
import {
  CACHE,
  COFID_URL,
  FNDDS_URL,
  IMAGES,
  UA,
  parseCsv,
  readWiki,
  wikiFile,
  type FnddsPortion,
  type ImageMeta,
  type SourceEntry,
  type WikiPage,
} from './sources.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return res;
    if (res.status !== 429 || attempt >= 5) throw new Error(`${res.status} ${url}`);
    // Rate-limited: honour Retry-After, else back off.
    await sleep(1000 * (Number(res.headers.get('retry-after')) || 5 * (attempt + 1)));
  }
}
const num = (v: string | undefined): number | null => {
  if (v === undefined || v === '' || v === 'N') return null;
  if (v === 'Tr') return 0; // trace
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function fetchFndds() {
  const zip = unzipSync(new Uint8Array(await (await get(FNDDS_URL)).arrayBuffer()));
  const file = (name: string) =>
    parseCsv(strFromU8(Object.entries(zip).find(([k]) => k.endsWith(`/${name}`))![1]));
  // Survey foods use the legacy nutrient numbers: 208 energy, 203 protein, 204 fat, 205 carbs, 291 fibre.
  const NBR: Record<string, keyof SourceEntry> = {
    '208': 'kcal',
    '203': 'protein_g',
    '204': 'fat_g',
    '205': 'carbs_g',
    '291': 'fibre_g',
  };
  const entries: Record<string, SourceEntry> = {};
  for (const f of file('food.csv'))
    entries[f.fdc_id!] = {
      id: f.fdc_id!,
      name: f.description!,
      kcal: null,
      protein_g: null,
      carbs_g: null,
      fat_g: null,
      fibre_g: null,
    };
  for (const n of file('food_nutrient.csv')) {
    const key = NBR[n.nutrient_id!];
    const e = entries[n.fdc_id!];
    if (key && e) (e as Record<string, unknown>)[key] = num(n.amount);
  }
  const portions: FnddsPortion[] = file('food_portion.csv').map((p) => ({
    fdc_id: p.fdc_id!,
    description: p.portion_description!,
    grams: Number(p.gram_weight),
  }));
  writeFileSync(join(CACHE, 'fndds.json'), JSON.stringify(entries));
  writeFileSync(join(CACHE, 'fndds-portions.json'), JSON.stringify(portions));
  console.log(`FNDDS: ${Object.keys(entries).length} foods, ${portions.length} portions`);
}

/** Reads one sheet of an .xlsx (shared strings + inline values) into rows of strings. */
function xlsxSheet(zip: Record<string, Uint8Array>, sheetName: string): string[][] {
  const txt = (p: string) => strFromU8(zip[p]!);
  const unescape = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const shared = [...txt('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    unescape(m[1]!.replace(/<[^>]+>/g, '')),
  );
  const rid = new RegExp(`<sheet [^>]*name="${sheetName}"[^>]*r:id="([^"]+)"`).exec(
    txt('xl/workbook.xml'),
  )![1];
  const target = new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(
    txt('xl/_rels/workbook.xml.rels'),
  )![1]!;
  const sheet = txt(`xl/${target.replace(/^\/?xl\//, '')}`);
  const col = (ref: string) =>
    [...ref.match(/^[A-Z]+/)![0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [...sheet.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
    const row: string[] = [];
    for (const c of r[1]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[3] ?? '')?.[1];
      const t = /<t[^>]*>([\s\S]*?)<\/t>/.exec(c[3] ?? '')?.[1];
      row[col(c[1]!)] =
        c[2]!.includes('t="s"') && v !== undefined ? shared[Number(v)]! : unescape(v ?? t ?? '');
    }
    return Array.from(row, (x) => x ?? '');
  });
}

async function fetchCofid() {
  const zip = unzipSync(new Uint8Array(await (await get(COFID_URL)).arrayBuffer()));
  const [head, , , ...rows] = xlsxSheet(zip, '1.3 Proximates');
  const at = (name: string) => head!.indexOf(name);
  const c = {
    code: at('Food Code'),
    name: at('Food Name'),
    kcal: at('Energy (kcal) (kcal)'),
    protein: at('Protein (g)'),
    fat: at('Fat (g)'),
    carbs: at('Carbohydrate (g)'),
    fibre: at('AOAC fibre (g)'), // AOAC, the same method as FNDDS dietary fibre (NSP is not comparable)
  };
  if (Object.values(c).some((i) => i < 0)) throw new Error('CoFID: unexpected proximates header');
  const entries: Record<string, SourceEntry> = {};
  for (const r of rows)
    if (r[c.code])
      entries[r[c.code]!] = {
        id: r[c.code]!,
        name: r[c.name]!,
        kcal: num(r[c.kcal]),
        protein_g: num(r[c.protein]),
        fat_g: num(r[c.fat]),
        carbs_g: num(r[c.carbs]),
        fibre_g: num(r[c.fibre]),
      };
  writeFileSync(join(CACHE, 'cofid.json'), JSON.stringify(entries));
  console.log(`CoFID: ${Object.keys(entries).length} foods`);
}

async function fetchWiki(title: string): Promise<WikiPage> {
  const q = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    redirects: '1',
    prop: 'extracts|pageimages|revisions',
    explaintext: '1',
    piprop: 'name',
    rvprop: 'ids',
    titles: title,
  });
  const page = (
    (await (await get(`https://en.wikipedia.org/w/api.php?${q}`)).json()) as {
      query: { pages: Array<Record<string, unknown>> };
    }
  ).query.pages[0]!;
  if (page.missing) throw new Error(`Wikipedia: no article "${title}"`);
  const resolved = String(page.title);
  return {
    title: resolved,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(resolved.replace(/ /g, '_'))}`,
    revid: (page.revisions as Array<{ revid: number }>)[0]!.revid,
    text: String(page.extract ?? ''),
    image: (page.pageimage as string | undefined) ?? null,
  };
}

const ACCEPTED_LICENSE = /^(cc0|public domain|cc by(-sa)? \d(\.\d)?)/i;
async function fetchImage(family: string, file: string): Promise<ImageMeta | string> {
  const q = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '480',
    titles: `File:${file}`,
  });
  const info = (
    (await (await get(`https://commons.wikimedia.org/w/api.php?${q}`)).json()) as {
      query: { pages: Array<{ imageinfo?: Array<Record<string, unknown>> }> };
    }
  ).query.pages[0]?.imageinfo?.[0];
  if (!info) return `${family}: no Commons metadata for ${file}`;
  const meta = info.extmetadata as Record<string, { value: string } | undefined>;
  const license = meta.LicenseShortName?.value ?? '';
  if (!ACCEPTED_LICENSE.test(license)) return `${family}: licence "${license}" not accepted`;
  const credit = (meta.Artist?.value ?? 'Unknown')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const ext =
    String(info.thumburl)
      .match(/\.(jpe?g|png|webp)$/i)?.[1]
      ?.toLowerCase() ?? 'jpg';
  const path = `images/${family}.${ext === 'jpeg' ? 'jpg' : ext}`;
  const bytes = new Uint8Array(await (await get(String(info.thumburl))).arrayBuffer());
  writeFileSync(join(IMAGES, `${family}.${ext === 'jpeg' ? 'jpg' : ext}`), bytes);
  return { family, file, path, credit, license, source_url: String(info.descriptionurl) };
}

mkdirSync(join(CACHE, 'wiki'), { recursive: true });
mkdirSync(IMAGES, { recursive: true });
await fetchFndds();
await fetchCofid();

const titles = new Set<string>();
for (const f of FAMILIES) {
  f.articles.forEach((t) => titles.add(t));
  for (const c of [...f.may_contain, ...f.jain_conflicts])
    c.evidence.forEach((e) => titles.add(e.article));
}
const pages = new Map<string, WikiPage>();
for (const t of [...titles].sort()) {
  if (existsSync(wikiFile(t))) {
    pages.set(t, readWiki(t)); // cached on an earlier run
    continue;
  }
  const page = await fetchWiki(t);
  pages.set(t, page);
  writeFileSync(wikiFile(t), JSON.stringify(page));
  await sleep(1000);
}
console.log(`Wikipedia: ${pages.size} articles`);

const images: ImageMeta[] = [];
for (const f of FAMILIES.filter((x) => x.image)) {
  const file = pages.get(f.articles[0]!)?.image;
  const r = file ? await fetchImage(f.id, file) : `${f.id}: article has no lead image`;
  if (typeof r === 'string') console.log(`  image skipped: ${r}`);
  else images.push(r);
  await sleep(1000);
}
writeFileSync(join(CACHE, 'images.json'), JSON.stringify(images, null, 2));
writeFileSync(
  join(CACHE, 'manifest.json'),
  JSON.stringify({ retrieved_at: new Date().toISOString().slice(0, 10) }),
);
console.log(`Images: ${images.length} with accepted licences`);
