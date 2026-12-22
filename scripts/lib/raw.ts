// Loads and validates the untouched raw dataset (data/raw/twiggy_genie_v1).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  RawDishSchema,
  RawIntentSchema,
  RawRestaurantSchema,
  type RawDish,
  type RawIntent,
  type RawRestaurant,
} from '@twiggy/shared';

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const RAW_DIR = join(REPO_ROOT, 'data/raw/twiggy_genie_v1');
const SUMS_FILE = join(REPO_ROOT, 'data/raw/SHA256SUMS');

export type RawDataset = {
  restaurants: RawRestaurant[];
  dishes: RawDish[];
  intents: RawIntent[];
  datasetSha256: string; // sha256 of SHA256SUMS = fingerprint of every raw file
};

const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

/** Throws if any raw file differs from data/raw/SHA256SUMS. */
export function verifyChecksums(): string {
  const sums = readFileSync(SUMS_FILE, 'utf8');
  const lines = sums.split('\n').filter((l) => l.trim());
  if (lines.length === 0) throw new Error('SHA256SUMS is empty');
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64}) [ *](.+)$/);
    if (!m) throw new Error(`Bad SHA256SUMS line: ${line}`);
    const actual = sha256(readFileSync(join(RAW_DIR, m[2]!.trim())));
    if (actual !== m[1]) throw new Error(`Checksum mismatch for ${m[2]}`);
  }
  return sha256(sums.replace(/\r\n/g, '\n'));
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(join(RAW_DIR, file), 'utf8'));
}

/** Validates every row; throws with the first bad row's path on failure. */
export function loadRawDataset(): RawDataset {
  const datasetSha256 = verifyChecksums();
  const parse = <T>(schema: z.ZodType<T>, file: string): T[] => {
    const res = z.array(schema).safeParse(readJson(file));
    if (!res.success) throw new Error(`${file}: ${z.prettifyError(res.error)}`);
    return res.data;
  };
  return {
    restaurants: parse(RawRestaurantSchema, 'restaurants.json'),
    dishes: parse(RawDishSchema, 'dishes.json'),
    intents: parse(RawIntentSchema, 'intents.json'),
    datasetSha256,
  };
}

/** Minimal RFC 4180 parser (quoted fields, doubled quotes). Returns rows as header-keyed records. */
export function readCsv(file: string): Record<string, string>[] {
  const text = readFileSync(join(RAW_DIR, file), 'utf8').replace(/\r\n/g, '\n');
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
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') endField();
    else if (c === '\n') endRow();
    else field += c;
  }
  if (field || row.length) endRow();
  const [header, ...body] = rows;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}
