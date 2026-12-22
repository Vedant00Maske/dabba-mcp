// pnpm data:verify — validates the raw dataset; exits non-zero on any failure (PLAN.md 6.1).
import { loadRawDataset } from './lib/raw.js';
import { checkDataset } from './lib/verify.js';
import { buildSnapshot } from './lib/catalogue.js';

try {
  const ds = loadRawDataset();
  const errors = checkDataset(ds);
  if (errors.length) {
    console.error(
      `data:verify FAILED (${errors.length} problems):\n- ${errors.slice(0, 50).join('\n- ')}`,
    );
    process.exit(1);
  }
  const snap = buildSnapshot(ds);
  const flagged = snap.restaurants.filter((r) => r.injectionFlagged).map((r) => r.id);
  console.log(
    [
      'data:verify OK',
      `  dataset sha256   ${ds.datasetSha256}`,
      `  restaurants      ${ds.restaurants.length} (closed: ${ds.restaurants.filter((r) => !r.is_open).length})`,
      `  dishes           ${ds.dishes.length}`,
      `  dish families    ${snap.families.length}`,
      `  cities           ${snap.cities.length}`,
      `  intents          ${ds.intents.length}`,
      `  injections       ${flagged.length}: ${flagged.join(', ')}`,
    ].join('\n'),
  );
} catch (e) {
  console.error(`data:verify FAILED: ${(e as Error).message}`);
  process.exit(1);
}
