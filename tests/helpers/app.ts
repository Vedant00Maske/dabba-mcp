// Integration harness: real Fastify app + fresh migrated/seeded Postgres + a controllable clock.
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Db } from '@twiggy/db';
import { buildApp } from '../../apps/server/src/app.js';
import { loadConfig, type Config } from '../../apps/server/src/config.js';
import type { AppDeps } from '../../apps/server/src/deps.js';
import { createCatalogue } from '../../apps/server/src/modules/catalogue/catalogue.js';
import { clearBearerCache } from '../../apps/server/src/modules/auth/tokens.js';
import { freshTestDb } from './db.js';
import { snapshot } from './catalogue.js';
import { loadRawDataset } from '../../scripts/lib/raw.js';
import { normaliseDataset } from '../../scripts/lib/catalogue.js';
import { seedCatalogue } from '../../scripts/lib/seed.js';

export const ORIGIN = 'http://localhost:5173';
export const SECRET = 'test-secret-'.padEnd(48, 'x');

export type Harness = {
  app: FastifyInstance;
  deps: AppDeps;
  db: Db;
  clock: { now: Date; advance(ms: number): void };
  close(): Promise<void>;
};

export async function startHarness(env: Record<string, string> = {}): Promise<Harness> {
  const db = await freshTestDb();
  await seedCatalogue(db, normaliseDataset(loadRawDataset()));
  const clock = {
    now: new Date('2026-12-22T08:00:00Z'),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
  };
  const config: Config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    AUTH_JWT_SECRETS: `k1:${SECRET}`,
    ALLOWED_ORIGINS: ORIGIN,
    RATE_LIMITS_ENABLED: 'false',
    SWEEP_ENABLED: 'false',
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
    ...env,
  });
  const deps: AppDeps = { config, db, catalogue: createCatalogue(snapshot), now: () => clock.now };
  clearBearerCache();
  const app = await buildApp(deps);
  await app.ready();
  return {
    app,
    deps,
    db,
    clock,
    async close() {
      await app.close();
      await db.$client.end();
    },
  };
}

/** Minimal cookie jar honouring Path (enough for /api/auth refresh-cookie scoping). */
export class Client {
  cookies = new Map<string, { value: string; path: string }>();
  constructor(private h: Harness) {}

  private cookieHeader(url: string) {
    return [...this.cookies]
      .filter(([, c]) => url.startsWith(c.path))
      .map(([k, c]) => `${k}=${c.value}`)
      .join('; ');
  }

  private store(res: LightMyRequestResponse) {
    for (const c of res.cookies as Array<{
      name: string;
      value: string;
      path?: string;
      maxAge?: number;
      expires?: Date;
    }>) {
      const expired = c.maxAge === 0 || (c.expires && c.expires.getTime() <= Date.now());
      if (expired || c.value === '') this.cookies.delete(c.name);
      else this.cookies.set(c.name, { value: c.value, path: c.path ?? '/' });
    }
  }

  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await this.h.app.inject({
      method: method as 'GET',
      url,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(this.cookies.size ? { cookie: this.cookieHeader(url) } : {}),
        ...headers,
      },
      ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
    });
    this.store(res);
    return res;
  }
  get = (url: string, headers?: Record<string, string>) => this.req('GET', url, undefined, headers);
  post = (url: string, body?: unknown, headers?: Record<string, string>) =>
    this.req('POST', url, body, headers);
  patch = (url: string, body?: unknown) => this.req('PATCH', url, body);
  del = (url: string) => this.req('DELETE', url);
}

let n = 0;
export const uniqueEmail = () => `user${Date.now()}${n++}@example.com`;
export const GOOD_PASSWORD = 'correct horse battery staple';

export async function signup(h: Harness, over: Record<string, unknown> = {}) {
  const c = new Client(h);
  const email = uniqueEmail();
  const res = await c.post('/api/auth/signup', {
    email,
    password: GOOD_PASSWORD,
    city: 'Bengaluru',
    diet: 'veg',
    allergens: [],
    ...over,
  });
  if (res.statusCode !== 201) throw new Error(`signup failed: ${res.body}`);
  return { client: c, email, profile: res.json().profile as { id: string } };
}
