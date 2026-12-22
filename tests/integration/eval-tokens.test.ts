import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Client, signup, startHarness, type Harness } from '../helpers/app.js';
import { clearBearerCache, lookupBearer } from '../../apps/server/src/modules/auth/tokens.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const evalToken = (body: unknown, headers: Record<string, string> = {}) =>
  h.app.inject({
    method: 'POST',
    url: '/api/eval/token',
    headers: { 'content-type': 'application/json', ...headers },
    payload: JSON.stringify(body),
  });

describe('POST /api/eval/token (contract)', () => {
  it('returns exactly {"token"} and creates a fresh eval user with that profile (no Origin needed)', async () => {
    const res = await evalToken({
      diet: 'veg',
      allergens: ['Peanuts', 'kiwi'],
      city: 'Bengaluru',
      budget: 500,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body)).toEqual(['token']);
    expect(body.token).toMatch(/^tw_eval_[A-Za-z0-9_-]{43}$/);
    const ctx = await lookupBearer(h.deps, body.token);
    expect(ctx?.kind).toBe('eval');
    const [u] = (
      await h.db.execute<{
        kind: string;
        diet: string;
        city: string;
        default_budget: number;
        expires_at: Date;
      }>(
        sql`SELECT kind, diet, city, default_budget, expires_at FROM users WHERE id = ${ctx!.userId}`,
      )
    ).rows;
    expect(u).toMatchObject({ kind: 'eval', diet: 'veg', city: 'Bengaluru', default_budget: 500 });
    expect(new Date(u!.expires_at).getTime() - h.clock.now.getTime()).toBe(24 * 3_600_000);
    const allergens = (
      await h.db.execute<{ allergen: string; is_canonical: boolean }>(
        sql`SELECT allergen, is_canonical FROM user_allergens WHERE user_id = ${ctx!.userId} ORDER BY allergen`,
      )
    ).rows;
    expect(allergens).toEqual([
      { allergen: 'kiwi', is_canonical: false },
      { allergen: 'peanut', is_canonical: true },
    ]);
  });

  it('every call creates a different user', async () => {
    const a = (await evalToken({ diet: 'jain', city: 'Mumbai' })).json().token;
    const b = (await evalToken({ diet: 'jain', city: 'Mumbai' })).json().token;
    expect((await lookupBearer(h.deps, a))!.userId).not.toBe(
      (await lookupBearer(h.deps, b))!.userId,
    );
  });

  it('is lenient: case-insensitive diet, city aliases, unknown fields ignored, default budget', async () => {
    const res = await evalToken({ diet: 'NonVeg', city: 'bangalore', allergens: [], extra: true });
    expect(res.statusCode).toBe(200);
    const ctx = await lookupBearer(h.deps, res.json().token);
    const [u] = (
      await h.db.execute<{ diet: string; city: string; default_budget: number }>(
        sql`SELECT diet, city, default_budget FROM users WHERE id = ${ctx!.userId}`,
      )
    ).rows;
    expect(u).toEqual({ diet: 'nonveg', city: 'Bengaluru', default_budget: 500 });
  });

  it.each([
    [{ diet: 'vegan', city: 'Pune' }, 'VALIDATION_FAILED'],
    [{ diet: 'veg', city: 'Kolkata' }, 'UNSUPPORTED_CITY'],
    [{ city: 'Pune' }, 'VALIDATION_FAILED'],
    [{ diet: 'veg', city: 'Pune', budget: 10 }, 'VALIDATION_FAILED'],
  ])('400 for %j', async (body, want) => {
    const res = await evalToken(body);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe(want);
  });

  it('cleans up expired eval users when a new token is created', async () => {
    const old = (await evalToken({ diet: 'veg', city: 'Pune' })).json().token;
    const oldUser = (await lookupBearer(h.deps, old))!.userId;
    h.clock.advance(25 * 3_600_000);
    clearBearerCache();
    expect(await lookupBearer(h.deps, old)).toBeNull(); // token expired
    await evalToken({ diet: 'veg', city: 'Pune' });
    const [r] = (
      await h.db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM users WHERE id = ${oldUser}`,
      )
    ).rows;
    expect(r!.n).toBe(0);
  });

  it('can be switched off', async () => {
    const off = await startHarness({ EVAL_TOKEN_ENABLED: 'false' });
    try {
      const res = await off.app.inject({
        method: 'POST',
        url: '/api/eval/token',
        headers: { 'content-type': 'application/json' },
        payload: '{"diet":"veg","city":"Pune"}',
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });
});

describe('personal MCP tokens', () => {
  it('create (shown once) → list (no secret) → revoke → bearer lookup fails', async () => {
    const { client } = await signup(h);
    const created = await client.post('/api/me/tokens', { label: 'Cursor on laptop' });
    expect(created.statusCode).toBe(201);
    const { token, id } = created.json();
    expect(token).toMatch(/^tw_mcp_/);
    expect(await lookupBearer(h.deps, token)).toMatchObject({ kind: 'mcp' });
    const list = (await client.get('/api/me/tokens')).json().tokens;
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(token);
    expect((await client.del(`/api/me/tokens/${id}`)).statusCode).toBe(200);
    expect(await lookupBearer(h.deps, token)).toBeNull();
  });

  it("can't revoke another user's token", async () => {
    const a = await signup(h);
    const b = await signup(h);
    const { id } = (await a.client.post('/api/me/tokens', {})).json();
    expect((await b.client.del(`/api/me/tokens/${id}`)).statusCode).toBe(404);
  });

  it('stores only hashes', async () => {
    const { client } = await signup(h);
    const { token } = (await client.post('/api/me/tokens', {})).json();
    const rows = (
      await h.db.execute<{ token_hash: Buffer }>(sql`SELECT token_hash FROM auth_tokens`)
    ).rows;
    expect(rows.some((r) => r.token_hash.toString('utf8').includes(token))).toBe(false);
  });

  it('rejects malformed bearer tokens without a database lookup', async () => {
    expect(await lookupBearer(h.deps, 'tw_mcp_short')).toBeNull();
    expect(await lookupBearer(h.deps, "tw_mcp_' OR 1=1 --")).toBeNull();
  });

  it('anonymous users cannot create tokens', async () => {
    expect((await new Client(h).post('/api/me/tokens', {})).statusCode).toBe(401);
  });
});
