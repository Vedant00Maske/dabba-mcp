// pnpm db:seed — idempotent seed from the raw dataset (enrichment arrives in M8).
import { createDb } from '@twiggy/db';
import { loadRawDataset } from './lib/raw.js';
import { checkDataset } from './lib/verify.js';
import { normaliseDataset } from './lib/catalogue.js';
import { seedCatalogue } from './lib/seed.js';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL (or DATABASE_URL_UNPOOLED) is required');

const ds = loadRawDataset();
const errors = checkDataset(ds);
if (errors.length)
  throw new Error(`Dataset invalid; run pnpm data:verify (${errors.length} problems)`);

const db = createDb(url, { max: 1 });
try {
  const res = await seedCatalogue(db, normaliseDataset(ds));
  console.log(`db:seed OK  catalogue_version=${res.catalogueVersion.slice(0, 12)}…`, res.counts);
} finally {
  await db.$client.end();
}
