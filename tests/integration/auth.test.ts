import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { sql } from 'drizzle-orm';
import {
  Client,
  GOOD_PASSWORD,
  ORIGIN,
  SECRET,
  signup,
  startHarness,
  uniqueEmail,
  type Harness,
} from '../helpers/app.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const MIN = 60_000;
const DAY = 86_400_000;
const code = (res: { json(): { error?: { code: string } } }) => res.json().error?.code;

describe('signup and login', () => {
  it('sets both session cookies with the right flags', async () => {
    const c = new Client(h);
    const res = await c.post('/api/auth/signup', {
      email: uniqueEmail(),
      password: GOOD_PASSWORD,
      city: 'Bangalore',
      diet: 'Veg',
      allergens: ['Peanuts', 'mushroom'],
    });
    expect(res.statusCode).toBe(201);
    const cookies = res.cookies as Array<Record<string, unknown>>;
    const at = cookies.find((x) => x.name === '__Host-tw_at')!;
    const rt = cookies.find((x) => x.name === '__Secure-tw_rt')!;
    expect(at).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(rt).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/api/auth',
    });
    expect(res.json().profile).toMatchObject({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [
        { name: 'mushroom', kind: 'custom' },
        { name: 'peanut', kind: 'canonical' },
      ],
    });
  });

  it.each([
    [{ password: 'short' }, 'VALIDATION_FAILED'],
    [{ password: 'QwertyUiop' }, 'WEAK_PASSWORD'],
    [{ city: 'Kolkata' }, 'UNSUPPORTED_CITY'],
    [{ diet: 'vegan' }, 'VALIDATION_FAILED'],
    [{ user_id: 'x' }, 'VALIDATION_FAILED'],
  ])('rejects %j', async (over, want) => {
    const res = await new Client(h).post('/api/auth/signup', {
      email: uniqueEmail(),
      password: GOOD_PASSWORD,
      city: 'Pune',
      diet: 'veg',
      ...over,
    });
    expect(res.statusCode).toBe(400);
    expect(code(res)).toBe(want);
    if (want === 'UNSUPPORTED_CITY')
      expect(res.json().error.details.supported_cities).toHaveLength(6);
  });

  it('rejects a duplicate email case-insensitively', async () => {
    const { email } = await signup(h);
    const res = await new Client(h).post('/api/auth/signup', {
      email: email.toUpperCase(),
      password: GOOD_PASSWORD,
      city: 'Pune',
      diet: 'veg',
    });
    expect(res.statusCode).toBe(409);
  });

  it('login: same generic error for a wrong password and an unknown email', async () => {
    const { email } = await signup(h);
    const wrong = await new Client(h).post('/api/auth/login', {
      email,
      password: 'nope nope nope',
    });
    const unknown = await new Client(h).post('/api/auth/login', {
      email: uniqueEmail(),
      password: GOOD_PASSWORD,
    });
    expect([wrong.statusCode, unknown.statusCode]).toEqual([401, 401]);
    expect(wrong.json().error.message).toBe(unknown.json().error.message);
    const ok = await new Client(h).post('/api/auth/login', {
      email: email.toUpperCase(),
      password: GOOD_PASSWORD,
    });
    expect(ok.statusCode).toBe(200);
  });
});

describe('access tokens', () => {
  it('GET /api/me works with the cookie and fails without it', async () => {
    const { client } = await signup(h);
    expect((await client.get('/api/me')).statusCode).toBe(200);
    const anon = await new Client(h).get('/api/me');
    expect([anon.statusCode, code(anon)]).toEqual([401, 'UNAUTHENTICATED']);
  });

  it('REST never accepts a bearer token', async () => {
    const { client } = await signup(h);
    const at = client.cookies.get('__Host-tw_at')!.value;
    const res = await new Client(h).get('/api/me', { authorization: `Bearer ${at}` });
    expect(res.statusCode).toBe(401);
  });

  it('rejects tampered tokens: bad signature, alg none, wrong audience, unknown kid', async () => {
    const { client, profile } = await signup(h);
    const at = client.cookies.get('__Host-tw_at')!.value;
    const [hd, pl] = at.split('.');
    const enc = new TextEncoder();
    const sign = (claims: Record<string, unknown>, kid = 'k1', aud = 'twiggy-web') =>
      new SignJWT({ sid: '00000000-0000-0000-0000-000000000000', typ: 'access', ...claims })
        .setProtectedHeader({ alg: 'HS256', kid })
        .setSubject(profile.id)
        .setIssuer('twiggy')
        .setAudience(aud)
        .setIssuedAt(Math.floor(h.clock.now.getTime() / 1000))
        .setExpirationTime(Math.floor(h.clock.now.getTime() / 1000) + 900)
        .sign(enc.encode(SECRET));
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url')}.${pl}.`;
    const tampered = [
      `${hd}.${pl}.AAAA`,
      none,
      await sign({}, 'k1', 'other-aud'),
      await sign({}, 'k9'),
    ];
    for (const t of tampered) {
      const res = await new Client(h).get('/api/me', { cookie: `__Host-tw_at=${t}` });
      expect(res.statusCode).toBe(401);
    }
  });

  it('expired access token → ACCESS_EXPIRED; refresh restores access', async () => {
    const { client } = await signup(h);
    h.clock.advance(16 * MIN);
    const expired = await client.get('/api/me');
    expect([expired.statusCode, code(expired)]).toEqual([401, 'ACCESS_EXPIRED']);
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(200);
    expect((await client.get('/api/me')).statusCode).toBe(200);
  });
});

describe('refresh rotation', () => {
  it('rotates on every use; the refresh cookie is only sent to /api/auth', async () => {
    const { client } = await signup(h);
    const first = client.cookies.get('__Secure-tw_rt')!.value;
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(200);
    expect(client.cookies.get('__Secure-tw_rt')!.value).not.toBe(first);
  });

  it('reuse of an old token after the grace period revokes the whole session', async () => {
    const { client } = await signup(h);
    const old = client.cookies.get('__Secure-tw_rt')!.value;
    await client.post('/api/auth/refresh');
    h.clock.advance(11_000);
    const thief = await new Client(h).post('/api/auth/refresh', undefined, {
      cookie: `__Secure-tw_rt=${old}`,
    });
    expect([thief.statusCode, code(thief)]).toEqual([401, 'REFRESH_REUSE']);
    // The legitimate holder's newer token is dead too: the session ended.
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(401);
    const [audit] = (
      await h.db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM audit_events WHERE code = 'REFRESH_REUSE'`,
      )
    ).rows;
    expect(audit!.n).toBeGreaterThan(0);
  });

  it('reuse within the grace period is a race (409), not theft', async () => {
    const { client } = await signup(h);
    const old = client.cookies.get('__Secure-tw_rt')!.value;
    await client.post('/api/auth/refresh');
    const res = await new Client(h).post('/api/auth/refresh', undefined, {
      cookie: `__Secure-tw_rt=${old}`,
    });
    expect([res.statusCode, code(res)]).toEqual([409, 'REFRESH_RACE']);
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(200);
  });

  it('two concurrent refreshes with the same token: one wins, one is told to retry', async () => {
    const { client } = await signup(h);
    const rt = client.cookies.get('__Secure-tw_rt')!.value;
    const tab = () =>
      new Client(h).post('/api/auth/refresh', undefined, { cookie: `__Secure-tw_rt=${rt}` });
    const codes = (await Promise.all([tab(), tab()])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });

  it('refresh expires after 14 idle days; the session ends after 30 days regardless', async () => {
    const a = await signup(h);
    h.clock.advance(15 * DAY);
    expect((await a.client.post('/api/auth/refresh')).statusCode).toBe(401);
    const b = await signup(h);
    for (let i = 0; i < 3; i++) {
      h.clock.advance(9 * DAY); // days 9, 18, 27: always within the 14-day idle window
      expect((await b.client.post('/api/auth/refresh')).statusCode).toBe(200);
    }
    h.clock.advance(4 * DAY); // day 31: past the 30-day absolute limit
    expect((await b.client.post('/api/auth/refresh')).statusCode).toBe(401);
  });
});

describe('logout, sessions, password', () => {
  it('logout revokes the session and clears cookies', async () => {
    const { client } = await signup(h);
    const rt = client.cookies.get('__Secure-tw_rt')!.value;
    expect((await client.post('/api/auth/logout')).statusCode).toBe(200);
    expect(client.cookies.size).toBe(0);
    expect(
      (await new Client(h).post('/api/auth/refresh', undefined, { cookie: `__Secure-tw_rt=${rt}` }))
        .statusCode,
    ).toBe(401);
  });

  it('logout-all ends every session', async () => {
    const { client, email } = await signup(h);
    const other = new Client(h);
    await other.post('/api/auth/login', { email, password: GOOD_PASSWORD });
    await client.post('/api/auth/logout-all');
    expect((await other.post('/api/auth/refresh')).statusCode).toBe(401);
  });

  it('caps active sessions at 10 (oldest revoked)', async () => {
    const { client, email } = await signup(h);
    for (let i = 0; i < 10; i++) {
      h.clock.advance(1000);
      await new Client(h).post('/api/auth/login', { email, password: GOOD_PASSWORD });
    }
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(401);
  });

  it('password change revokes other sessions and keeps this one', async () => {
    const { client, email } = await signup(h);
    const other = new Client(h);
    await other.post('/api/auth/login', { email, password: GOOD_PASSWORD });
    const res = await client.post('/api/me/password', {
      current_password: GOOD_PASSWORD,
      new_password: 'another long passphrase',
    });
    expect(res.statusCode).toBe(200);
    expect((await other.post('/api/auth/refresh')).statusCode).toBe(401);
    expect((await client.post('/api/auth/refresh')).statusCode).toBe(200);
    expect(
      (await new Client(h).post('/api/auth/login', { email, password: 'another long passphrase' }))
        .statusCode,
    ).toBe(200);
  });

  it('sensitive actions re-check the session in the database', async () => {
    const { client, email } = await signup(h);
    const other = new Client(h);
    await other.post('/api/auth/login', { email, password: GOOD_PASSWORD });
    await other.post('/api/auth/logout-all');
    // Access JWT still valid for up to 15 min, but changing allergens needs a live session.
    expect((await client.get('/api/me')).statusCode).toBe(200);
    const res = await client.patch('/api/me', { allergens: [] });
    expect([res.statusCode, code(res)]).toEqual([401, 'SESSION_REVOKED']);
    // Non-sensitive profile fields still work until the access token expires.
    expect((await client.patch('/api/me', { display_name: 'Asha' })).statusCode).toBe(200);
  });

  it("lists sessions and can revoke one; cannot revoke another user's", async () => {
    const a = await signup(h);
    const b = await signup(h);
    const list = (await a.client.get('/api/me/sessions')).json().sessions;
    expect(list).toHaveLength(1);
    expect(list[0].current).toBe(true);
    expect((await b.client.del(`/api/me/sessions/${list[0].id}`)).statusCode).toBe(404);
  });
});

describe('CSRF and input hygiene', () => {
  it('state-changing requests need an allowed Origin', async () => {
    const { client } = await signup(h);
    expect(
      (await client.post('/api/auth/logout', undefined, { origin: 'https://evil.example' }))
        .statusCode,
    ).toBe(403);
    const noOrigin = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: `__Host-tw_at=${client.cookies.get('__Host-tw_at')!.value}` },
    });
    expect(noOrigin.statusCode).toBe(403);
  });

  it('bodies must be JSON', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      payload: 'email=a',
    });
    expect(res.statusCode).toBe(415);
  });

  it('security headers are set', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.headers['strict-transport-security']).toMatch(/max-age=31536000/);
    expect(res.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('readyz checks the database and snapshot version', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/readyz' });
    expect(res.json()).toMatchObject({ ok: true, database: 'up' });
  });
});

describe('rate limits (Postgres-backed)', () => {
  it('login: 5 per minute per IP, then 429 with retry-after', async () => {
    const rl = await startHarness({ RATE_LIMITS_ENABLED: 'true' });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push(
          (await new Client(rl).post('/api/auth/login', { email: uniqueEmail(), password: 'x' }))
            .statusCode,
        );
      }
      expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
      const last = await new Client(rl).post('/api/auth/login', {
        email: uniqueEmail(),
        password: 'x',
      });
      expect(last.statusCode).toBe(429);
      expect(last.headers['retry-after']).toBeDefined();
    } finally {
      await rl.close();
    }
  });

  it('5 failures lock the email for 15 minutes, even with the right password', async () => {
    const rl = await startHarness({ RATE_LIMITS_ENABLED: 'true' });
    try {
      const { email } = await signup(rl);
      for (let i = 0; i < 5; i++) {
        rl.clock.advance(61_000); // stay under the per-IP per-minute limit
        await new Client(rl).post('/api/auth/login', { email, password: 'wrong wrong wrong' });
      }
      rl.clock.advance(61_000);
      expect(
        (await new Client(rl).post('/api/auth/login', { email, password: GOOD_PASSWORD }))
          .statusCode,
      ).toBe(429);
      rl.clock.advance(15 * MIN);
      expect(
        (await new Client(rl).post('/api/auth/login', { email, password: GOOD_PASSWORD }))
          .statusCode,
      ).toBe(200);
    } finally {
      await rl.close();
    }
  });
});
