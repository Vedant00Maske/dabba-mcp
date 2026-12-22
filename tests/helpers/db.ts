// Integration-test database: a separate database (twiggy_test), wiped and migrated per test file.
import { sql } from 'drizzle-orm';
import { createDb, runMigrations, type Db } from '@twiggy/db';

export async function freshTestDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url)
    throw new Error('TEST_DATABASE_URL is required for integration tests (see .env.example)');
  if (!/test/.test(new URL(url).pathname))
    throw new Error('Refusing to wipe a database whose name lacks "test"');
  const db = createDb(url, { max: 2 });
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(db);
  return db;
}
