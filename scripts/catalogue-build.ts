// pnpm catalogue:build — writes the snapshot into apps/server/generated (runs in the Vercel build).
// catalogue.js is imported by the server so the bundler inlines it: no runtime file path to resolve.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadRawDataset, REPO_ROOT } from './lib/raw.js';
import { normaliseDataset, snapshotFromNormalised } from './lib/catalogue.js';

const OUT = join(REPO_ROOT, 'apps/server/generated');
// Dish photos are served by the web app at /dishes (credited in dish_facts.v1.json).
const IMAGES_OUT = join(REPO_ROOT, 'apps/web/public/dishes');

const normalised = normaliseDataset(loadRawDataset());
const snap = snapshotFromNormalised(normalised);
rmSync(IMAGES_OUT, { recursive: true, force: true });
cpSync(join(REPO_ROOT, 'data/enrichment/images'), IMAGES_OUT, { recursive: true });
const json = JSON.stringify(snap);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'catalogue.json'), json);
// JSON.parse of a string literal parses faster than an equivalent object literal.
writeFileSync(join(OUT, 'catalogue.js'), `export default JSON.parse(${JSON.stringify(json)});\n`);
writeFileSync(
  join(OUT, 'catalogue.d.ts'),
  "import type { CatalogueSnapshot } from '@twiggy/shared';\ndeclare const snapshot: CatalogueSnapshot;\nexport default snapshot;\n",
);
console.log(
  `catalogue:build OK  version=${snap.version.slice(0, 12)}…  ${snap.restaurants.length} restaurants, ${snap.dishes.length} dishes, ${snap.families.length} families`,
);
if (normalised.unreviewedFamilies.length)
  console.log(
    `  note: ${normalised.unreviewedFamilies.length} enrichment families not yet reviewed (data/enrichment/REVIEW.md)`,
  );
