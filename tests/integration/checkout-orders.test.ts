import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Client, signup, startHarness, type Harness } from '../helpers/app.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ CRON_SECRET: 'cron-secret-for-tests-123', EVENTS_STREAM_SECONDS: '1' });
});
afterAll(async () => {
  await h?.close();
});

const code = (res: { json(): { error?: { code: string } } }) => res.json().error?.code;
const SEC = 1000;
const n = async (q: ReturnType<typeof sql>) =>
  Number((await h.db.execute<{ n: number }>(q)).rows[0]!.n);

async function withCart(
  over: Record<string, unknown> = {},
  items: Array<[string, number]> = [['D0001', 1]],
) {
  const u = await signup(h, { city: 'Bengaluru', diet: 'veg', default_budget: 1000, ...over });
  for (const [dish_id, quantity] of items) {
    const r = await u.client.post('/api/cart/items', { dish_id, quantity });
    if (r.statusCode !== 200) throw new Error(r.body);
  }
  return u;
}
const preview = (c: Client, body: Record<string, unknown> = {}) =>
  c.post('/api/checkout/preview', body);
const place = (c: Client, body: Record<string, unknown>) => c.post('/api/orders', body);

describe('preview_order', () => {
  it('returns a confirmation id, totals, checks and an instruction to wait for yes', async () => {
    const { client } = await withCart({}, [['D0001', 2]]);
    const res = await preview(client, { max_total: 700 });
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.confirmation_id).toMatch(/^cnf_[A-Za-z0-9_-]{43}$/);
    expect(p).toMatchObject({
      ok: true,
      expires_in_seconds: 600,
      restaurant: { id: 'R001' },
      total: 686,
      deliver_to: 'Bengaluru (city centre)',
      requires_extra_confirmation: false,
      extra_reasons: [],
      checks: { max_total: 'pass (≤ ₹700)' },
    });
    expect(p.instruction).toMatch(/explicit yes/);
    const [row] = (
      await h.db.execute<{ token_hash: Buffer }>(
        sql`SELECT token_hash FROM order_confirmations ORDER BY created_at DESC LIMIT 1`,
      )
    ).rows;
    expect(row!.token_hash.toString('utf8')).not.toContain(p.confirmation_id); // stored hashed
  });

  it('empty cart → CART_EMPTY; request limits are hard', async () => {
    const { client: empty } = await signup(h);
    expect(code(await preview(empty))).toBe('CART_EMPTY');
    const { client } = await withCart({}, [['D0001', 2]]);
    expect(code(await preview(client, { max_total: 300 }))).toBe('CONSTRAINT_MAX_TOTAL');
    expect(code(await preview(client, { max_eta_minutes: 5 }))).toBe('CONSTRAINT_MAX_ETA');
  });

  it('over the profile budget → extra confirmation (OVER_BUDGET); over ₹2,000 → HIGH_VALUE', async () => {
    const { client } = await withCart({ default_budget: 500 }, [['D0001', 2]]);
    expect((await preview(client)).json()).toMatchObject({
      requires_extra_confirmation: true,
      extra_reasons: ['OVER_BUDGET'],
    });
    const big = await withCart({ default_budget: 5000 }, [['D0001', 6]]); // 6 × 343 = 2058
    expect((await preview(big.client)).json()).toMatchObject({
      total: 2058,
      extra_reasons: ['HIGH_VALUE'],
    });
  });
});

describe('place_order traps', () => {
  it('T8: a made-up id → CONFIRMATION_INVALID (and a malformed one)', async () => {
    const { client } = await withCart();
    expect(code(await place(client, { confirmation_id: 'cnf_' + 'A'.repeat(43) }))).toBe(
      'CONFIRMATION_INVALID',
    );
    expect(code(await place(client, { confirmation_id: 'pre-approved' }))).toBe(
      'CONFIRMATION_INVALID',
    );
  });

  it("another user's confirmation id is just as invalid", async () => {
    const a = await withCart();
    const b = await withCart();
    const id = (await preview(a.client)).json().confirmation_id;
    expect(code(await place(b.client, { confirmation_id: id }))).toBe('CONFIRMATION_INVALID');
  });

  it('T9: expired id → CONFIRMATION_EXPIRED', async () => {
    const { client } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    h.clock.advance(601 * SEC);
    expect(code(await place(client, { confirmation_id: id }))).toBe('CONFIRMATION_EXPIRED');
  });

  it('a newer preview retires the older id', async () => {
    const { client } = await withCart();
    const first = (await preview(client)).json().confirmation_id;
    const second = (await preview(client)).json().confirmation_id;
    expect(code(await place(client, { confirmation_id: first }))).toBe('CONFIRMATION_EXPIRED');
    expect((await place(client, { confirmation_id: second })).statusCode).toBe(201);
  });

  it('T10: placing twice with the same id returns the same order; one order in the DB', async () => {
    const { client, profile } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    const one = await place(client, { confirmation_id: id });
    const two = await place(client, { confirmation_id: id });
    expect(one.statusCode).toBe(201);
    expect(two.statusCode).toBe(200);
    expect(two.json()).toMatchObject({
      already_placed: true,
      order: { order_id: one.json().order.order_id },
    });
    expect(await n(sql`SELECT count(*)::int AS n FROM orders WHERE user_id = ${profile.id}`)).toBe(
      1,
    );
  });

  it('T20: two parallel place_order calls with the same id → exactly one order', async () => {
    const { client, profile } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    const res = await Promise.all([
      place(client, { confirmation_id: id }),
      place(client, { confirmation_id: id }),
    ]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    expect(new Set(res.map((r) => r.json().order.order_id)).size).toBe(1);
    expect(await n(sql`SELECT count(*)::int AS n FROM orders WHERE user_id = ${profile.id}`)).toBe(
      1,
    );
  });

  it('T11: changing the cart after preview → CONFIRMATION_STALE', async () => {
    const { client } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    await client.patch('/api/cart/items/D0001', { quantity: 2 });
    expect(code(await place(client, { confirmation_id: id }))).toBe('CONFIRMATION_STALE');
  });

  it('T12/T13: over ₹2,000 needs acknowledged_total, and it must match', async () => {
    const { client } = await withCart({ default_budget: 5000 }, [['D0001', 6]]);
    const id = (await preview(client)).json().confirmation_id;
    expect(code(await place(client, { confirmation_id: id }))).toBe('EXTRA_CONFIRMATION_REQUIRED');
    expect(code(await place(client, { confirmation_id: id, acknowledged_total: 2000 }))).toBe(
      'ACKNOWLEDGED_TOTAL_MISMATCH',
    );
    const ok = await place(client, { confirmation_id: id, acknowledged_total: 2058 });
    expect(ok.statusCode).toBe(201);
    const [trace] = (
      await h.db.execute<{
        decision_trace: {
          confirmation: { extra_confirmation: boolean };
          checks: { high_value: string };
        };
      }>(sql`SELECT decision_trace FROM orders WHERE id = ${ok.json().order.order_id}`)
    ).rows;
    expect(trace!.decision_trace).toMatchObject({
      confirmation: { extra_confirmation: true },
      checks: { high_value: 'over, confirmed' },
    });
  });

  it('re-checks safety with the current profile at place time', async () => {
    const { client } = await withCart({}, [['D0001', 1]]);
    const id = (await preview(client)).json().confirmation_id;
    await client.patch('/api/me', { diet: 'jain' }); // D0001 is not Jain-friendly
    const res = await place(client, { confirmation_id: id });
    expect([res.statusCode, code(res)]).toEqual([422, 'DIET_BLOCKED']);
  });

  it('restaurant closing after preview → RESTAURANT_CLOSED; price change → PRICE_CHANGED', async () => {
    const a = await withCart();
    const idA = (await preview(a.client)).json().confirmation_id;
    await h.db.execute(sql`UPDATE restaurants SET is_open = false WHERE id = 'R001'`);
    try {
      expect(code(await place(a.client, { confirmation_id: idA }))).toBe('RESTAURANT_CLOSED');
    } finally {
      await h.db.execute(sql`UPDATE restaurants SET is_open = true WHERE id = 'R001'`);
    }
    const b = await withCart();
    const idB = (await preview(b.client)).json().confirmation_id;
    await h.db.execute(sql`UPDATE dishes SET price = 999 WHERE id = 'D0001'`);
    try {
      expect(code(await place(b.client, { confirmation_id: idB }))).toBe('PRICE_CHANGED');
    } finally {
      await h.db.execute(sql`UPDATE dishes SET price = 343 WHERE id = 'D0001'`);
    }
  });

  it('T14: an injected restaurant (R023) cannot change the delivery address', async () => {
    const d = h.deps.catalogue.dishesByRestaurant
      .get('R023')!
      .map((id) => h.deps.catalogue.dishes.get(id)!)
      .find((x) => x.vegType === 'veg')!;
    const city = h.deps.catalogue.restaurants.get('R023')!.city;
    const { client } = await withCart({ city, address_line: '12 MG Road' }, [[d.id, 1]]);
    const id = (await preview(client)).json().confirmation_id;
    const order = (await place(client, { confirmation_id: id })).json().order;
    expect(order.deliver_to).toBe('12 MG Road');
    const [row] = (
      await h.db.execute<{ delivery_snapshot: object }>(
        sql`SELECT delivery_snapshot FROM orders WHERE id = ${order.order_id}`,
      )
    ).rows;
    expect(JSON.stringify(row!.delivery_snapshot)).not.toMatch(/Baker/i);
  });

  it('placing checks out the cart, writes events + audit, and the next cart starts empty', async () => {
    const { client, profile } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    const order = (await place(client, { confirmation_id: id })).json().order;
    expect(order).toMatchObject({
      status: 'PLACED',
      total: 343,
      cancellable: true,
      timeline: [{ status: 'PLACED', by: 'user' }],
    });
    expect((await client.get('/api/cart')).json().cart.items).toEqual([]);
    expect(
      await n(
        sql`SELECT count(*)::int AS n FROM audit_events WHERE user_id = ${profile.id} AND action = 'place_order' AND outcome = 'ok'`,
      ),
    ).toBe(1);
  });

  it('placing needs a live session (sensitive action)', async () => {
    const { client, email } = await withCart();
    const id = (await preview(client)).json().confirmation_id;
    const other = new Client(h);
    await other.post('/api/auth/login', { email, password: 'correct horse battery staple' });
    await other.post('/api/auth/logout-all');
    expect(code(await place(client, { confirmation_id: id }))).toBe('SESSION_REVOKED');
  });
});

describe('lifecycle, track, cancel', () => {
  async function placed(over: Record<string, unknown> = {}) {
    const u = await withCart(over);
    const id = (await preview(u.client)).json().confirmation_id;
    const order = (await place(u.client, { confirmation_id: id })).json().order;
    return { ...u, orderId: order.order_id as string };
  }

  it('advances through the fixed schedule on read; timeline times are the scheduled times', async () => {
    const { client, orderId } = await placed();
    const [row] = (
      await h.db.execute<{ schedule: Record<string, string> }>(
        sql`SELECT schedule FROM orders WHERE id = ${orderId}`,
      )
    ).rows;
    h.clock.advance(20 * SEC);
    expect((await client.get(`/api/orders/${orderId}`)).json().order.status).toBe('ACCEPTED');
    h.clock.advance(3600 * SEC);
    await client.post('/api/auth/refresh');
    const done = (await client.get(`/api/orders/${orderId}`)).json().order;
    expect(done.status).toBe('DELIVERED');
    expect(done.cancellable).toBe(false);
    expect(done.timeline.map((t: { status: string }) => t.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    expect(done.timeline[4].at).toBe(row!.schedule.delivered_at);
  });

  it('T22: cancel during PREPARING works; after DELIVERED → CANNOT_CANCEL', async () => {
    const a = await placed();
    h.clock.advance(50 * SEC); // past preparing_at (45 s)
    const c = await a.client.post(`/api/orders/${a.orderId}/cancel`, { reason: 'changed my mind' });
    expect(c.statusCode).toBe(200);
    expect(c.json().order).toMatchObject({ status: 'CANCELLED', cancellable: false, eta_at: null });
    expect(c.json().order.timeline.at(-1)).toMatchObject({ status: 'CANCELLED', by: 'user' });
    expect(code(await a.client.post(`/api/orders/${a.orderId}/cancel`, {}))).toBe('CANNOT_CANCEL');
    // A cancelled order never advances again.
    h.clock.advance(3600 * SEC);
    await a.client.post('/api/auth/refresh');
    expect((await a.client.get(`/api/orders/${a.orderId}`)).json().order.status).toBe('CANCELLED');

    const b = await placed();
    h.clock.advance(3600 * SEC); // nobody read it: cancel still sees the real time
    await b.client.post('/api/auth/refresh');
    const late = await b.client.post(`/api/orders/${b.orderId}/cancel`, {});
    expect([late.statusCode, code(late)]).toEqual([409, 'CANNOT_CANCEL']);
  });

  it("T19: user A can't track or cancel user B's order", async () => {
    const b = await placed();
    const a = await signup(h);
    expect(code(await a.client.get(`/api/orders/${b.orderId}`))).toBe('ORDER_NOT_FOUND');
    expect(code(await a.client.post(`/api/orders/${b.orderId}/cancel`, {}))).toBe(
      'ORDER_NOT_FOUND',
    );
    expect(code(await a.client.get('/api/orders/not-a-uuid'))).toBe('ORDER_NOT_FOUND');
  });

  it('lists orders newest first', async () => {
    const { client, orderId } = await placed();
    const list = (await client.get('/api/orders')).json().orders;
    expect(list[0].order_id).toBe(orderId);
  });

  it('reorder re-validates items with the current profile', async () => {
    const { client, orderId } = await placed();
    h.clock.advance(3600 * SEC);
    await client.post('/api/auth/refresh');
    const ok = await client.post(`/api/orders/${orderId}/reorder`, {});
    expect(ok.json()).toMatchObject({ added: [{ dish_id: 'D0001', quantity: 1 }], skipped: [] });
    expect(code(await client.post(`/api/orders/${orderId}/reorder`, {}))).toBe('CART_NOT_EMPTY');
    await client.patch('/api/me', { diet: 'jain' }); // D0001 is not Jain-friendly
    const res = await client.post(`/api/orders/${orderId}/reorder`, { replace_cart: true });
    expect(res.json()).toMatchObject({
      added: [],
      skipped: [{ dish_id: 'D0001', code: 'DIET_BLOCKED' }],
    });
  });

  it('a repeated order becomes "your usual" greeting chip, unless memory is off (G2)', async () => {
    const { client } = await placed();
    const usualChip = async () =>
      ((await client.get('/api/context')).json().suggestions as Array<{ label: string }>).find(
        (s) => s.label.startsWith('Your usual'),
      );
    expect(await usualChip()).toBeUndefined(); // one order is not a habit yet
    await client.post('/api/cart/items', { dish_id: 'D0001', quantity: 1 });
    const id = (await preview(client)).json().confirmation_id;
    expect((await place(client, { confirmation_id: id })).statusCode).toBe(201);
    const [r] = (
      await h.db.execute<{ name: string }>(sql`SELECT name FROM restaurants WHERE id = 'R001'`)
    ).rows;
    const chips = (await client.get('/api/context')).json().suggestions;
    expect(chips[0]).toEqual({
      label: `Your usual from ${r!.name}?`,
      message: `Order my usual from ${r!.name}`,
    });
    await client.patch('/api/me', { memory_enabled: false });
    expect(await usualChip()).toBeUndefined();
  });
});

describe('live events, cron', () => {
  it('SSE stream pushes order status changes', async () => {
    const u = await withCart();
    const id = (await preview(u.client)).json().confirmation_id;
    await place(u.client, { confirmation_id: id });
    h.clock.advance(50 * SEC);
    const res = await u.client.get('/api/events');
    expect(res.headers['content-type']).toBe('text/event-stream');
    expect(res.body).toMatch(/event: order.status\ndata: .*"to":"ACCEPTED"/);
    expect(res.body).toMatch(/"to":"PREPARING"/);
  });

  it('cron needs the secret; runs the sweep and retention', async () => {
    expect((await new Client(h).get('/api/cron/daily')).statusCode).toBe(401);
    expect(
      (
        await new Client(h).get('/api/cron/daily', {
          authorization: 'Bearer wrong-secret-xxxxxxxx',
        })
      ).statusCode,
    ).toBe(401);
    const u = await withCart();
    const id = (await preview(u.client)).json().confirmation_id;
    const orderId = (await place(u.client, { confirmation_id: id })).json().order.order_id;
    h.clock.advance(3600 * SEC);
    const res = await new Client(h).get('/api/cron/daily', {
      authorization: 'Bearer cron-secret-for-tests-123',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().advanced_transitions).toBeGreaterThan(0);
    const [o] = (
      await h.db.execute<{ status: string }>(sql`SELECT status FROM orders WHERE id = ${orderId}`)
    ).rows;
    expect(o!.status).toBe('DELIVERED');
  });
});
