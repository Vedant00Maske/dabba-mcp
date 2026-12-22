// pnpm db:migrate — applies committed SQL migrations (CI uses the direct/unpooled URL).
import { createDb } from './client.js';
import { runMigrations } from './migrate.js';

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL (or DATABASE_URL_UNPOOLED) is required');
const db = createDb(url, { max: 1 });
await runMigrations(db);
await db.$client.end();
console.log('migrations applied');
