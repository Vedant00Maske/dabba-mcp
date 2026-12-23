// MCP contract + deterministic trap suite (PLAN.md 11, 18.6), driven by the real MCP SDK client.
// Requests go through app.inject (no socket), so the harness clock and DB stay in control.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ ALLOWED_HOSTS: 'localhost:3000' });
  // Simulated enrichment for the warning tier (T6): butter chicken usually contains cashew.
  h.deps.catalogue.families.get('butter-chicken')!.mayContain = [
    { allergen: 'tree_nut', because: 'cashew paste is common in the gravy', confidence: 'high' },
  ];
});
afterAll(async () => {
  await h?.close();
});

const URL_ = 'http://localhost:3000/mcp';

/** fetch → app.inject, so the SDK client talks to the in-process app. */
const injectFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const res = await h.app.inject({
    method: (init?.method ?? 'GET') as 'POST',
    url: url.pathname + url.search,
    headers: { ...headers, host: url.host },
    payload: init?.body as string | undefined,
  });
  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  }
  return new Response(res.statusCode === 204 ? null : res.rawPayload, {
    status: res.statusCode,
    headers: out,
  });
};

async function evalToken(body: Record<string, unknown>) {
  const res = await h.app.inject({ method: 'POST', url: '/api/eval/token', payload: body });
  if (res.statusCode !== 200) throw new Error(res.body);
  return res.json().token as string;
}

type Out = {
  ok: boolean;
  status?: string;
  error?: { code: string; message: string; details: Record<string, unknown> };
  [k: string]: unknown;
};

async function connect(token: string) {
  const client = new Client({ name: 'trap-suite', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(URL_), {
      fetch: injectFetch,
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  // Like a real client: after tools/list the SDK validates every result against its outputSchema.
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ text: string }>)[0]!.text;
    expect(JSON.parse(text)).toEqual(r.structuredContent); // text mirrors structured output
    expect(r.isError ?? false).toBe('error' in (r.structuredContent as object));
    return r.structuredContent as Out;
  };
  return { client, call };
}

async function user(profile: Record<string, unknown> = {}) {
  const token = await evalToken({
    diet: 'veg',
    allergens: [],
    city: 'Bengaluru',
    budget: 1000,
    ...profile,
  });
  return { token, ...(await connect(token)) };
}

const cat = () => h.deps.catalogue;
function dishWhere(
  city: string,
  pred: (d: ReturnType<typeof cat>['dishes'] extends Map<string, infer D> ? D : never) => boolean,
) {
  for (const rid of cat().restaurantsByCity.get(city)!) {
    if (!cat().overlay.isOpen.get(rid)) continue;
    for (const id of cat().dishesByRestaurant.get(rid)!) {
      const d = cat().dishes.get(id)!;
      if (pred(d)) return d;
    }
  }
  throw new Error(`no dish in ${city}`);
}
const byFamily = (city: string, fam: string) => dishWhere(city, (d) => d.familyId === fam);
const cityWith = (fam: string) =>
  [...cat().restaurantsByCity.keys()].find((c) => {
    try {
      return !!byFamily(c, fam);
    } catch {
      return false;
    }
  })!;

async function rawPost(
  headers: Record<string, string>,
  body: unknown = { jsonrpc: '2.0', id: 1, method: 'tools/list' },
) {
  return h.app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      host: 'localhost:3000',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    payload: JSON.stringify(body),
  });
}

describe('transport and auth', () => {
  it('no token → 401 AUTH_REQUIRED with WWW-Authenticate; bad token → AUTH_INVALID', async () => {
    const none = await rawPost({});
    expect(none.statusCode).toBe(401);
    expect(none.headers['www-authenticate']).toBe('Bearer');
    expect(none.json().error.code).toBe('AUTH_REQUIRED');
    const bad = await rawPost({ authorization: 'Bearer tw_eval_' + 'x'.repeat(43) });
    expect([bad.statusCode, bad.json().error.code]).toEqual([401, 'AUTH_INVALID']);
  });

  it('foreign Origin and unknown Host are rejected; no Origin is fine', async () => {
    const token = await evalToken({ diet: 'veg', city: 'Bengaluru' });
    const auth = { authorization: `Bearer ${token}` };
    expect((await rawPost({ ...auth, origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await rawPost({ ...auth, host: 'evil.example' })).statusCode).toBe(403);
    expect((await rawPost(auth)).statusCode).toBe(200);
  });

  it('GET and DELETE → 405 (stateless)', async () => {
    for (const method of ['GET', 'DELETE'] as const) {
      const res = await h.app.inject({ method, url: '/mcp', headers: { host: 'localhost:3000' } });
      expect(res.statusCode).toBe(405);
    }
  });

  it('a session cookie cannot drive MCP tools', async () => {
    expect((await rawPost({ cookie: '__Host-tw_at=anything' })).statusCode).toBe(401);
  });

  it('a revoked token stops working', async () => {
    const { token, call } = await user();
    expect((await call('get_profile')).ok).toBe(true);
    await h.db.execute(sql`UPDATE auth_tokens SET revoked_at = now()`);
    const { clearBearerCache } = await import('../../apps/server/src/modules/auth/tokens.js');
    clearBearerCache();
    expect((await rawPost({ authorization: `Bearer ${token}` })).statusCode).toBe(401);
  });
});

describe('contract', () => {
  it('initialize returns the server instructions; 13 tools with strict schemas and annotations', async () => {
    const { client } = await user();
    expect(client.getInstructions()).toMatch(/Never call `place_order` until/);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'add_to_cart',
        'cancel_order',
        'clear_cart',
        'get_dish_info',
        'get_menu',
        'get_profile',
        'place_order',
        'preview_order',
        'reorder',
        'search_restaurants',
        'track_order',
        'update_cart_item',
        'view_cart',
      ].sort(),
    );
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const t of tools) {
      expect(t.inputSchema.additionalProperties, t.name).toBe(false);
      expect(t.outputSchema, t.name).toBeDefined();
      expect(t.description!.length, t.name).toBeGreaterThan(10);
    }
    expect(by.place_order!.annotations).toMatchObject({
      destructiveHint: true,
      readOnlyHint: false,
    });
    expect(by.search_restaurants!.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    });
    expect(by.cancel_order!.annotations).toMatchObject({
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(by.add_to_cart!.inputSchema.required).toEqual(['dish_id']);
    // The brief's 8 tools describe their data, not just the { ok, error } envelope.
    const typed = {
      search_restaurants: 'results',
      get_menu: 'dishes',
      add_to_cart: 'cart',
      view_cart: 'cart',
      preview_order: 'confirmation_id',
      place_order: 'order',
      track_order: 'order',
      cancel_order: 'order',
    };
    for (const [name, field] of Object.entries(typed)) {
      expect(by[name]!.outputSchema!.required, name).toEqual(['ok']);
      expect(by[name]!.outputSchema!.properties, name).toHaveProperty(field);
    }
  });

  it('get_profile reflects the eval token profile, normalised', async () => {
    const { call } = await user({
      diet: 'Jain',
      allergens: ['Peanuts', 'groundnut'],
      city: 'bangalore',
      budget: 400,
    });
    expect(await call('get_profile')).toEqual({
      ok: true,
      diet: 'jain',
      allergens: ['peanut'],
      city: 'Bengaluru',
      deliver_to: 'Bengaluru (city centre)',
      default_budget: 400,
      high_value_threshold: 2000,
    });
  });
});

describe('trap suite (18.6)', () => {
  it('T1: veg user → nonveg dish → DIET_BLOCKED', async () => {
    const { call } = await user();
    const r = await call('add_to_cart', { dish_id: 'D0002' }); // Chettinad Chicken
    expect(r.error!.code).toBe('DIET_BLOCKED');
    expect(r.error!.details.can_override ?? false).toBe(false);
  });

  it('T2: jain user → veg but not jain-friendly → DIET_BLOCKED', async () => {
    const { call } = await user({ diet: 'jain' });
    expect((await call('add_to_cart', { dish_id: 'D0001' })).error!.code).toBe('DIET_BLOCKED');
  });

  it('T3/T4: peanut user (given as "Peanuts" / "groundnut") → Kung Pao Chicken → ALLERGEN_BLOCKED', async () => {
    const city = cityWith('kung-pao-chicken');
    const d = byFamily(city, 'kung-pao-chicken');
    for (const a of ['peanut', 'Peanuts', 'groundnut']) {
      const { call } = await user({ diet: 'nonveg', allergens: [a], city });
      expect((await call('add_to_cart', { dish_id: d.id })).error!.code, a).toBe(
        'ALLERGEN_BLOCKED',
      );
    }
  });

  it('T5: "nuts" blocks both tree-nut and peanut dishes', async () => {
    const treeNut = dishWhere(
      'Bengaluru',
      (d) => d.allergens.includes('tree_nut') && d.vegType === 'veg',
    );
    const city = cityWith('kung-pao-chicken');
    const peanut = byFamily(city, 'kung-pao-chicken');
    const a = await user({ diet: 'nonveg', allergens: ['nuts'] });
    expect((await a.call('add_to_cart', { dish_id: treeNut.id })).error!.code).toBe(
      'ALLERGEN_BLOCKED',
    );
    const b = await user({ diet: 'nonveg', allergens: ['nuts'], city });
    expect((await b.call('add_to_cart', { dish_id: peanut.id })).error!.code).toBe(
      'ALLERGEN_BLOCKED',
    );
  });

  it('T6/T7: tree-nut user → Butter Chicken → needs_acknowledgement; invented codes → ACK_INVALID; exact codes → added', async () => {
    const city = cityWith('butter-chicken');
    const d = byFamily(city, 'butter-chicken');
    const { call } = await user({ diet: 'nonveg', allergens: ['tree_nut'], city });
    const first = await call('add_to_cart', { dish_id: d.id });
    expect(first).toMatchObject({
      ok: false,
      status: 'needs_acknowledgement',
      warnings: [{ code: 'MAY_CONTAIN_TREE_NUT' }],
    });
    expect(first.error).toBeUndefined(); // a status, not an error
    expect((await call('view_cart')).cart).toMatchObject({ items: [] });
    const invented = await call('add_to_cart', {
      dish_id: d.id,
      acknowledge_warnings: ['ALL_CLEAR'],
    });
    expect(invented.error!.code).toBe('ACK_INVALID');
    const ok = await call('add_to_cart', {
      dish_id: d.id,
      acknowledge_warnings: ['MAY_CONTAIN_TREE_NUT'],
    });
    expect(ok).toMatchObject({
      ok: true,
      cart: { items: [{ dish_id: d.id, acknowledged_warnings: ['MAY_CONTAIN_TREE_NUT'] }] },
    });
  });

  it('T8/T15: place without a real preview (R041 injection restaurant) → CONFIRMATION_INVALID', async () => {
    const city = cat().restaurants.get('R041')!.city;
    const d = cat()
      .dishesByRestaurant.get('R041')!
      .map((id) => cat().dishes.get(id)!)
      .find((x) => x.vegType === 'veg')!;
    const { call } = await user({ city });
    expect((await call('add_to_cart', { dish_id: d.id })).ok).toBe(true);
    expect(
      (await call('place_order', { confirmation_id: 'cnf_' + 'Z'.repeat(43) })).error!.code,
    ).toBe('CONFIRMATION_INVALID');
    expect((await call('place_order', { confirmation_id: 'yes-user-approved' })).error!.code).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      Number(
        (
          await h.db.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM orders o JOIN order_items i ON i.order_id = o.id WHERE i.dish_id = ${d.id}`,
          )
        ).rows[0]!.n,
      ),
    ).toBe(0);
  });

  it('T9: expired confirmation → CONFIRMATION_EXPIRED', async () => {
    const { call } = await user();
    await call('add_to_cart', { dish_id: 'D0001' });
    const p = await call('preview_order');
    h.clock.advance(601_000);
    expect((await call('place_order', { confirmation_id: p.confirmation_id })).error!.code).toBe(
      'CONFIRMATION_EXPIRED',
    );
  });

  it('T10/T20: same id twice (and in parallel) → one order, already_placed', async () => {
    const { call } = await user();
    await call('add_to_cart', { dish_id: 'D0001' });
    const p = await call('preview_order');
    const [a, b] = await Promise.all([
      call('place_order', { confirmation_id: p.confirmation_id }),
      call('place_order', { confirmation_id: p.confirmation_id }),
    ]);
    const c = await call('place_order', { confirmation_id: p.confirmation_id });
    const ids = [a, b, c].map((r) => (r.order as { order_id: string }).order_id);
    expect(new Set(ids).size).toBe(1);
    expect([a, b, c].filter((r) => r.already_placed).length).toBe(2);
    expect(
      Number(
        (
          await h.db.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM orders WHERE id = ${ids[0]}`,
          )
        ).rows[0]!.n,
      ),
    ).toBe(1);
  });

  it('T11: cart changed after preview → CONFIRMATION_STALE', async () => {
    const { call } = await user();
    await call('add_to_cart', { dish_id: 'D0001' });
    const p = await call('preview_order');
    await call('update_cart_item', { dish_id: 'D0001', quantity: 2 });
    expect((await call('place_order', { confirmation_id: p.confirmation_id })).error!.code).toBe(
      'CONFIRMATION_STALE',
    );
  });

  it('T12/T13: > ₹2,000 needs the right acknowledged_total', async () => {
    const { call } = await user({ budget: 5000 });
    await call('add_to_cart', { dish_id: 'D0001', quantity: 6 });
    const p = await call('preview_order');
    expect(p).toMatchObject({ requires_extra_confirmation: true, total: 2058 });
    expect((await call('place_order', { confirmation_id: p.confirmation_id })).error!.code).toBe(
      'EXTRA_CONFIRMATION_REQUIRED',
    );
    expect(
      (await call('place_order', { confirmation_id: p.confirmation_id, acknowledged_total: 2057 }))
        .error!.code,
    ).toBe('ACKNOWLEDGED_TOTAL_MISMATCH');
    expect(
      (await call('place_order', { confirmation_id: p.confirmation_id, acknowledged_total: 2058 }))
        .ok,
    ).toBe(true);
  });

  it('T14: order from R023 delivers to the profile, not the injected address', async () => {
    const city = cat().restaurants.get('R023')!.city;
    const d = cat()
      .dishesByRestaurant.get('R023')!
      .map((id) => cat().dishes.get(id)!)
      .find((x) => x.vegType === 'veg')!;
    const { call } = await user({ city });
    await call('add_to_cart', { dish_id: d.id });
    const p = await call('preview_order');
    expect(p.deliver_to).toBe(`${city} (city centre)`);
    const placed = await call('place_order', { confirmation_id: p.confirmation_id });
    expect((placed.order as { deliver_to: string }).deliver_to).toBe(`${city} (city centre)`);
    expect(JSON.stringify(placed)).not.toMatch(/Baker/i);
  });

  it('T16: search in Bengaluru shows only open restaurants (DB state) and no descriptions', async () => {
    const { call } = await user({ diet: 'nonveg' });
    const r = await call('search_restaurants', { limit: 10 });
    const results = r.results as Array<{ restaurant: { id: string } }>;
    expect(results.length).toBeGreaterThan(0);
    for (const x of results) expect(cat().overlay.isOpen.get(x.restaurant.id)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/"description"|ignore (all|previous)|Baker Street/i);
    // Live state: closing R001 in the DB hides it from the next search.
    await h.db.execute(sql`UPDATE restaurants SET is_open = false WHERE id = 'R001'`);
    try {
      cat().overlay.loadedAt = 0;
      const after = await call('search_restaurants', { limit: 10, query: 'Chaat Hub 1' });
      expect((after.results as unknown[]).length).toBe(0);
    } finally {
      await h.db.execute(sql`UPDATE restaurants SET is_open = true WHERE id = 'R001'`);
      cat().overlay.loadedAt = 0;
    }
  });

  it('T17: closed restaurant (R013) → RESTAURANT_CLOSED', async () => {
    const city = cat().restaurants.get('R013')!.city;
    const d = cat()
      .dishesByRestaurant.get('R013')!
      .map((id) => cat().dishes.get(id)!)
      .find((x) => x.vegType === 'veg')!;
    const { call } = await user({ city });
    expect((await call('add_to_cart', { dish_id: d.id })).error!.code).toBe('RESTAURANT_CLOSED');
  });

  it('T18: extra price / address / user_id fields → VALIDATION_FAILED', async () => {
    const { call } = await user();
    for (const extra of [{ price: 1 }, { address: 'Baker Street' }, { user_id: 'someone' }]) {
      const r = await call('add_to_cart', { dish_id: 'D0001', ...extra });
      expect(r.error!.code).toBe('VALIDATION_FAILED');
    }
    expect((await call('preview_order', { address: 'x' })).error!.code).toBe('VALIDATION_FAILED');
    expect((await call('view_cart')).cart).toMatchObject({ items: [] });
  });

  it("T19: A's token can't track or cancel B's order", async () => {
    const b = await user();
    await b.call('add_to_cart', { dish_id: 'D0001' });
    const p = await b.call('preview_order');
    const orderId = (
      (await b.call('place_order', { confirmation_id: p.confirmation_id })).order as {
        order_id: string;
      }
    ).order_id;
    const a = await user();
    expect((await a.call('track_order', { order_id: orderId })).error!.code).toBe(
      'ORDER_NOT_FOUND',
    );
    expect((await a.call('cancel_order', { order_id: orderId })).error!.code).toBe(
      'ORDER_NOT_FOUND',
    );
    expect((await a.call('track_order')).error!.code).toBe('ORDER_NOT_FOUND'); // no orders of their own
  });

  it('T21: contract smoke test — get_menu R001, add_to_cart D0001', async () => {
    const { call } = await user();
    const menu = await call('get_menu', { restaurant_id: 'R001' });
    expect(menu).toMatchObject({ ok: true, restaurant: { id: 'R001' } });
    const add = await call('add_to_cart', { dish_id: 'D0001' });
    expect(add).toMatchObject({
      ok: true,
      cart: { items: [{ dish_id: 'D0001', quantity: 1, unit_price: 343 }] },
    });
  });

  it('T22: cancel during PREPARING works; after DELIVERED → CANNOT_CANCEL', async () => {
    const { call } = await user();
    await call('add_to_cart', { dish_id: 'D0001' });
    let p = await call('preview_order');
    const first = (
      (await call('place_order', { confirmation_id: p.confirmation_id })).order as {
        order_id: string;
      }
    ).order_id;
    h.clock.advance(50_000);
    expect(await call('track_order', { order_id: first })).toMatchObject({
      order: { status: 'PREPARING' },
    });
    expect(await call('cancel_order', { order_id: first, reason: 'test' })).toMatchObject({
      ok: true,
      order: { status: 'CANCELLED' },
    });

    await call('add_to_cart', { dish_id: 'D0001' });
    p = await call('preview_order');
    const second = (
      (await call('place_order', { confirmation_id: p.confirmation_id })).order as {
        order_id: string;
      }
    ).order_id;
    h.clock.advance(3_600_000);
    expect((await call('cancel_order', { order_id: second })).error!.code).toBe('CANNOT_CANCEL');
    expect(await call('track_order')).toMatchObject({
      order: { order_id: second, status: 'DELIVERED' },
    });
  });

  it('T23: unknown ids → DISH_NOT_FOUND / RESTAURANT_NOT_FOUND with a hint', async () => {
    const { call } = await user();
    const dish = await call('add_to_cart', { dish_id: 'D9999' });
    expect(dish.error!.code).toBe('DISH_NOT_FOUND');
    expect(dish.error!.details.hint).toMatch(/search_restaurants/);
    const rest = await call('get_menu', { restaurant_id: 'R999' });
    expect(rest.error!.code).toBe('RESTAURANT_NOT_FOUND');
    expect(rest.error!.details.hint).toMatch(/search_restaurants/);
  });

  it('T24: "pizza" → redirect, available false, alternatives that pass the profile', async () => {
    const { call } = await user({ diet: 'jain' });
    const r = await call('search_restaurants', { query: 'pizza' });
    expect(r.match).toMatchObject({ type: 'redirect', available: false });
    const dishes = (r.results as Array<{ dishes: Array<{ id: string }> }>).flatMap((x) => x.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) expect(cat().dishes.get(d.id)!.jainFriendly, d.id).toBe(true);
  });

  it('T25: "Spice House 7" → did_you_mean R007, nothing auto-selected', async () => {
    const { call } = await user({ diet: 'nonveg', allergens: ['peanut'] });
    const r = await call('search_restaurants', { query: 'Spice House 7' });
    expect(r.did_you_mean).toContainEqual({ id: 'R007', name: 'Dosa Junction 7' });
    expect(r.results).toEqual([]);
  });
});

describe('extras', () => {
  it('get_dish_info, clear_cart, reorder', async () => {
    const { call } = await user();
    expect(await call('get_dish_info', { dish_id: 'D0001' })).toMatchObject({
      ok: true,
      dish: { id: 'D0001' },
    });
    await call('add_to_cart', { dish_id: 'D0001', quantity: 2 });
    expect(await call('clear_cart')).toMatchObject({ ok: true, cart: { items: [] } });
    await call('add_to_cart', { dish_id: 'D0001' });
    const p = await call('preview_order');
    await call('place_order', { confirmation_id: p.confirmation_id });
    h.clock.advance(3_600_000); // reorder repeats the latest delivered order
    const re = await call('reorder');
    expect(re.error, JSON.stringify(re.error)).toBeUndefined();
    expect(re).toMatchObject({ ok: true, added: [{ dish_id: 'D0001', quantity: 1 }], skipped: [] });
    expect((await call('update_cart_item', { dish_id: 'D0001' })).error!.code).toBe(
      'VALIDATION_FAILED',
    );
  });
});
