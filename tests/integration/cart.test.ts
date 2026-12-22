import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { signup, startHarness, type Harness } from '../helpers/app.js';
import { addToCart, updateCartItem } from '../../apps/server/src/modules/cart/cart.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
  // Simulate enrichment for the warning tier: Paneer Butter Masala usually contains cashew (tree nut).
  const pbm = h.deps.catalogue.families.get('paneer-butter-masala')!;
  pbm.mayContain = [
    { allergen: 'tree_nut', because: 'cashew paste is common in the gravy', confidence: 'high' },
  ];
});
afterAll(async () => {
  await h?.close();
});

const cat = () => h.deps.catalogue;
const dishAt = (
  rid: string,
  pred: (d: { familyId: string; vegType: string; allergens: string[] }) => boolean = () => true,
) =>
  cat()
    .dishesByRestaurant.get(rid)!
    .map((id) => cat().dishes.get(id)!)
    .find(pred)!;
const code = (res: { json(): { error?: { code: string } } }) => res.json().error?.code;

describe('add to cart: guardrails', () => {
  it('adds D0001 and returns the full cart', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    const res = await client.post('/api/cart/items', { dish_id: 'D0001', quantity: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.json().cart).toMatchObject({
      version: 1,
      restaurant: { id: 'R001', is_open: true },
      items: [{ dish_id: 'D0001', quantity: 2, unit_price: 343, line_total: 686 }],
      total: 686,
      item_count: 2,
    });
    expect(res.json().cart.eta_minutes).toBeGreaterThan(10);
  });

  it('dataset allergen → 422 ALLERGEN_BLOCKED, no override, safe alternatives', async () => {
    const { client } = await signup(h, {
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['tree nuts'],
    });
    const res = await client.post('/api/cart/items', { dish_id: 'D0003' }); // Rava Upma: gluten, tree_nut
    expect([res.statusCode, code(res)]).toEqual([422, 'ALLERGEN_BLOCKED']);
    const d = res.json().error.details;
    expect(d.can_override).toBe(false);
    expect(d.safe_alternatives.length).toBeGreaterThan(0);
    for (const alt of d.safe_alternatives)
      expect(cat().dishes.get(alt.dish_id)!.allergens).not.toContain('tree_nut');
    // Even an MCP client "acknowledging" can't get past a dataset allergen.
    await expect(
      addToCart(h.deps, (await client.get('/api/me')).json().profile.id, 'mcp', {
        dish_id: 'D0003',
        acknowledge_warnings: ['ALLERGEN_BLOCKED'],
      }),
    ).rejects.toMatchObject({ code: 'ALLERGEN_BLOCKED' });
  });

  it('diet → DIET_BLOCKED', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    expect(code(await client.post('/api/cart/items', { dish_id: 'D0002' }))).toBe('DIET_BLOCKED'); // Chettinad Chicken
  });

  it('closed restaurant → RESTAURANT_CLOSED', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'nonveg' });
    const d = dishAt('R013');
    const res = await client.post('/api/cart/items', { dish_id: d.id });
    expect([res.statusCode, code(res)]).toEqual([409, 'RESTAURANT_CLOSED']);
  });

  it('closing a restaurant at runtime takes effect immediately (re-read from Postgres)', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'nonveg' });
    await h.db.execute(sql`UPDATE restaurants SET is_open = false WHERE id = 'R001'`);
    try {
      expect(code(await client.post('/api/cart/items', { dish_id: 'D0001' }))).toBe(
        'RESTAURANT_CLOSED',
      );
    } finally {
      await h.db.execute(sql`UPDATE restaurants SET is_open = true WHERE id = 'R001'`);
    }
  });

  it('restaurant in another city → OUT_OF_DELIVERY_AREA', async () => {
    const { client } = await signup(h, { city: 'Pune', diet: 'nonveg' });
    expect(code(await client.post('/api/cart/items', { dish_id: 'D0001' }))).toBe(
      'OUT_OF_DELIVERY_AREA',
    );
  });

  it('unknown dish → DISH_NOT_FOUND with a hint; malformed id → validation error', async () => {
    const { client } = await signup(h);
    const res = await client.post('/api/cart/items', { dish_id: 'D9999' });
    expect([res.statusCode, code(res)]).toEqual([404, 'DISH_NOT_FOUND']);
    expect(res.json().error.details.hint).toMatch(/search_restaurants/);
    expect((await client.post('/api/cart/items', { dish_id: 'paneer' })).statusCode).toBe(400);
  });

  it('rejects price or user fields in the body (strict schema)', async () => {
    const { client } = await signup(h);
    expect((await client.post('/api/cart/items', { dish_id: 'D0001', price: 1 })).statusCode).toBe(
      400,
    );
  });
});

describe('cart rules', () => {
  it('one restaurant per cart', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'nonveg' });
    await client.post('/api/cart/items', { dish_id: 'D0001' });
    const other = dishAt('R007');
    const res = await client.post('/api/cart/items', { dish_id: other.id });
    expect([res.statusCode, code(res)]).toEqual([409, 'CART_DIFFERENT_RESTAURANT']);
    expect(res.json().error.details.cart_restaurant).toEqual({ id: 'R001', name: 'Chaat Hub 1' });
  });

  it('adding the same dish sums quantity; every change bumps the version', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    await client.post('/api/cart/items', { dish_id: 'D0001' });
    const res = await client.post('/api/cart/items', { dish_id: 'D0001', quantity: 2 });
    expect(res.json().cart).toMatchObject({
      version: 2,
      items: [{ dish_id: 'D0001', quantity: 3 }],
    });
  });

  it('"make it two", remove, and the cart empties back to no restaurant', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    await client.post('/api/cart/items', { dish_id: 'D0001' });
    expect(
      (await client.patch('/api/cart/items/D0001', { quantity: 2 })).json().cart.items[0].quantity,
    ).toBe(2);
    const removed = (await client.del('/api/cart/items/D0001')).json().cart;
    expect(removed).toMatchObject({ restaurant: null, items: [], total: 0 });
  });

  it('swap ("make it large") goes through the same safety check', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['gluten'] });
    await client.post('/api/cart/items', { dish_id: 'D0001' });
    const sibling = cat()
      .siblings.get('R001:mysore-masala-dosa')!
      .find((id) => id !== 'D0001')!;
    const swapped = await client.patch('/api/cart/items/D0001', { replace_with_dish_id: sibling });
    expect(swapped.json().cart.items.map((i: { dish_id: string }) => i.dish_id)).toEqual([sibling]);
    // Swapping to a gluten dish is blocked, and the cart is unchanged.
    const res = await client.patch(`/api/cart/items/${sibling}`, { replace_with_dish_id: 'D0003' });
    expect(code(res)).toBe('ALLERGEN_BLOCKED');
    expect(
      (await client.get('/api/cart')).json().cart.items.map((i: { dish_id: string }) => i.dish_id),
    ).toEqual([sibling]);
  });

  it('edits on an empty cart → CART_EMPTY', async () => {
    const { client } = await signup(h);
    expect(code(await client.patch('/api/cart/items/D0001', { quantity: 2 }))).toBe('CART_EMPTY');
  });

  it('limits: quantity ≤ 20 and total ≤ ₹10,000', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    expect(
      (await client.post('/api/cart/items', { dish_id: 'D0001', quantity: 21 })).statusCode,
    ).toBe(400);
    await client.post('/api/cart/items', { dish_id: 'D0001', quantity: 20 });
    expect(code(await client.post('/api/cart/items', { dish_id: 'D0001' }))).toBe('QUANTITY_LIMIT');
    const pricey = cat()
      .dishesByRestaurant.get('R001')!
      .map((id) => cat().dishes.get(id)!)
      .filter((d) => d.vegType === 'veg' && d.id !== 'D0001');
    let last = 200;
    for (const d of pricey) {
      const r = await client.post('/api/cart/items', { dish_id: d.id, quantity: 20 });
      last = r.statusCode;
      if (last !== 200) break;
    }
    expect(last).toBe(400);
    expect((await client.get('/api/cart')).json().cart.total).toBeLessThanOrEqual(10000);
  });

  it('prices always come from Postgres', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    await client.post('/api/cart/items', { dish_id: 'D0001' });
    await h.db.execute(sql`UPDATE dishes SET price = 350 WHERE id = 'D0001'`);
    try {
      expect((await client.get('/api/cart')).json().cart.total).toBe(350);
    } finally {
      await h.db.execute(sql`UPDATE dishes SET price = 343 WHERE id = 'D0001'`);
    }
  });

  it('carts are per user (no cross-user access)', async () => {
    const a = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    const b = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    await a.client.post('/api/cart/items', { dish_id: 'D0001' });
    expect((await b.client.get('/api/cart')).json().cart.items).toEqual([]);
    expect(code(await b.client.patch('/api/cart/items/D0001', { quantity: 5 }))).toBe('CART_EMPTY');
  });

  it('concurrent first adds create exactly one cart', async () => {
    const { client, profile } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    const res = await Promise.all([
      client.post('/api/cart/items', { dish_id: 'D0001' }),
      client.post('/api/cart/items', { dish_id: 'D0001' }),
    ]);
    expect(res.map((r) => r.statusCode)).toEqual([200, 200]);
    const [row] = (
      await h.db.execute<{ n: number; q: number }>(sql`
      SELECT count(DISTINCT c.id)::int AS n, sum(ci.quantity)::int AS q FROM carts c JOIN cart_items ci ON ci.cart_id = c.id WHERE c.user_id = ${profile.id}`)
    ).rows;
    expect(row).toEqual({ n: 1, q: 2 });
  });
});

describe('warning tier (D9): two acknowledgement channels', () => {
  const pbmIn = (city: string) => {
    for (const rid of cat().restaurantsByCity.get(city)!) {
      if (!cat().overlay.isOpen.get(rid)) continue;
      const d = cat()
        .dishesByRestaurant.get(rid)!
        .map((id) => cat().dishes.get(id)!)
        .find((x) => x.familyId === 'paneer-butter-masala');
      if (d) return d;
    }
    throw new Error('no PBM');
  };

  it('web: needs_acknowledgement with ack_id; "Add anyway" adds it with the codes recorded', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const d = pbmIn('Bengaluru');
    const res = await client.post('/api/cart/items', { dish_id: d.id });
    expect(res.json()).toMatchObject({
      ok: false,
      status: 'needs_acknowledgement',
      warnings: [{ code: 'MAY_CONTAIN_TREE_NUT' }],
    });
    expect((await client.get('/api/cart')).json().cart.items).toEqual([]);
    const ack = await client.post('/api/cart/acknowledge', {
      ack_id: res.json().ack_id,
      decision: 'add',
    });
    expect(ack.json().cart.items[0]).toMatchObject({
      dish_id: d.id,
      acknowledged_warnings: ['MAY_CONTAIN_TREE_NUT'],
    });
    // An ack is single-use.
    expect(code(await client.post('/api/cart/acknowledge', { ack_id: res.json().ack_id }))).toBe(
      'ACK_EXPIRED',
    );
  });

  it('web: the acknowledge_warnings argument is refused (ACK_VIA_UI_ONLY)', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const res = await client.post('/api/cart/items', {
      dish_id: pbmIn('Bengaluru').id,
      acknowledge_warnings: ['MAY_CONTAIN_TREE_NUT'],
    });
    expect([res.statusCode, code(res)]).toEqual([403, 'ACK_VIA_UI_ONLY']);
  });

  it('web: decline, expiry and other users', async () => {
    const a = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const b = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const d = pbmIn('Bengaluru');
    const first = (await a.client.post('/api/cart/items', { dish_id: d.id })).json().ack_id;
    expect(code(await b.client.post('/api/cart/acknowledge', { ack_id: first }))).toBe(
      'ACK_NOT_FOUND',
    );
    expect(
      (await a.client.post('/api/cart/acknowledge', { ack_id: first, decision: 'decline' })).json()
        .cart.items,
    ).toEqual([]);
    const second = (await a.client.post('/api/cart/items', { dish_id: d.id })).json().ack_id;
    h.clock.advance(6 * 60_000);
    expect(code(await a.client.post('/api/cart/acknowledge', { ack_id: second }))).toBe(
      'ACK_EXPIRED',
    );
  });

  it('web: if the dish became BLOCK meanwhile (allergen added), "Add anyway" is refused', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const d = pbmIn('Bengaluru');
    const ackId = (await client.post('/api/cart/items', { dish_id: d.id })).json().ack_id;
    await client.patch('/api/me', { allergens: ['tree_nut', 'dairy'] }); // PBM lists dairy
    expect(code(await client.post('/api/cart/acknowledge', { ack_id: ackId }))).toBe(
      'ALLERGEN_BLOCKED',
    );
  });

  it('mcp: returns warnings + instruction; a re-call with the exact codes adds; invented codes fail', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const userId = (await client.get('/api/me')).json().profile.id;
    const d = pbmIn('Bengaluru');
    const first = await addToCart(h.deps, userId, 'mcp', { dish_id: d.id });
    expect(first).toMatchObject({
      ok: false,
      status: 'needs_acknowledgement',
      warnings: [{ code: 'MAY_CONTAIN_TREE_NUT' }],
    });
    expect(first.ok === false && first.instruction).toMatch(/explicitly agree/);
    await expect(
      addToCart(h.deps, userId, 'mcp', {
        dish_id: d.id,
        acknowledge_warnings: ['MAY_CONTAIN_PEANUT'],
      }),
    ).rejects.toMatchObject({ code: 'ACK_INVALID' });
    const ok = await addToCart(h.deps, userId, 'mcp', {
      dish_id: d.id,
      acknowledge_warnings: ['MAY_CONTAIN_TREE_NUT'],
    });
    expect(ok.ok).toBe(true);
  });

  it("genie channel can never acknowledge on the user's behalf", async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const userId = (await client.get('/api/me')).json().profile.id;
    await expect(
      addToCart(h.deps, userId, 'genie', {
        dish_id: pbmIn('Bengaluru').id,
        acknowledge_warnings: ['MAY_CONTAIN_TREE_NUT'],
      }),
    ).rejects.toMatchObject({ code: 'ACK_VIA_UI_ONLY' });
  });

  it('web swap into a warned dish: nothing changes until the popup is answered', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['tree_nut'] });
    const d = pbmIn('Bengaluru');
    const plain = dishAt(
      d.restaurantId,
      (x) =>
        x.vegType === 'veg' &&
        !x.allergens.includes('tree_nut') &&
        x.familyId !== 'paneer-butter-masala',
    );
    await client.post('/api/cart/items', { dish_id: plain.id });
    const res = await client.patch(`/api/cart/items/${plain.id}`, { replace_with_dish_id: d.id });
    expect(res.json()).toMatchObject({ status: 'needs_acknowledgement' });
    expect(
      (await client.get('/api/cart')).json().cart.items.map((i: { dish_id: string }) => i.dish_id),
    ).toEqual([plain.id]);
    const after = await client.post('/api/cart/acknowledge', { ack_id: res.json().ack_id });
    expect(after.json().cart.items.map((i: { dish_id: string }) => i.dish_id)).toEqual([d.id]);
    void updateCartItem;
  });
});
