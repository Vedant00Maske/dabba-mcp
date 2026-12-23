// Shared paths, source registry and readers for the offline enrichment tools (PLAN.md 6.4).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/raw.js';

export const ENRICH_DIR = join(REPO_ROOT, 'data/enrichment');
export const CACHE = join(ENRICH_DIR, '.cache'); // git-ignored; `pnpm enrich:fetch` fills it
export const IMAGES = join(ENRICH_DIR, 'images');
export const UA = 'twiggy-genie-enrich/0.1 (offline data curation script)';

export const FNDDS_URL =
  'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2024-10-31.zip';
export const COFID_URL =
  'https://assets.publishing.service.gov.uk/media/60538b91e90e07527df82ae4/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx';

export const DATASETS = {
  fndds: {
    id: 'usda-fndds-2024-10',
    name: 'USDA FoodData Central: FNDDS survey foods (release 2024-10-31)',
    url: 'https://fdc.nal.usda.gov/download-datasets',
    license: 'Public domain (CC0 1.0)',
  },
  cofid: {
    id: 'cofid-2021',
    name: "McCance and Widdowson's Composition of Foods Integrated Dataset 2021 (Public Health England)",
    url: 'https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid',
    license: 'Open Government Licence v3.0',
  },
} as const;

export const wikiId = (title: string) => `wikipedia:${title}`;
export const wikiFile = (title: string) =>
  join(CACHE, 'wiki', `${title.replace(/[^A-Za-z0-9]+/g, '_')}.json`);
export type WikiPage = {
  title: string;
  url: string;
  revid: number;
  text: string;
  image: string | null;
};
export const readWiki = (title: string): WikiPage =>
  JSON.parse(readFileSync(wikiFile(title), 'utf8'));

export type Per100g = {
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
};
export type SourceEntry = { id: string; name: string } & Per100g;

/** Minimal RFC 4180 reader (quoted fields, doubled quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') endField();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += ch;
  }
  if (field || row.length) endRow();
  const [head, ...body] = rows;
  return body
    .filter((r) => r.length === head!.length)
    .map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]!])));
}

export const readEntries = (src: 'fndds' | 'cofid'): Record<string, SourceEntry> =>
  JSON.parse(readFileSync(join(CACHE, `${src}.json`), 'utf8'));

export type FnddsPortion = { fdc_id: string; description: string; grams: number };
export const readPortions = (): FnddsPortion[] =>
  JSON.parse(readFileSync(join(CACHE, 'fndds-portions.json'), 'utf8'));

export type ImageMeta = {
  family: string;
  file: string;
  path: string;
  credit: string;
  license: string;
  source_url: string;
};
export const readImages = (): ImageMeta[] =>
  JSON.parse(readFileSync(join(CACHE, 'images.json'), 'utf8'));
export const readManifest = (): { retrieved_at: string } =>
  JSON.parse(readFileSync(join(CACHE, 'manifest.json'), 'utf8'));
