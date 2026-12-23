// Genie agent tests (PLAN.md 12, 13): scripted models drive real turns through /api/chat.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { signup, startHarness, type Client, type Harness } from '../helpers/app.js';
import { llm, parseSse, scripted, type SseEvent, type Step } from '../helpers/llm.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
  h.deps.catalogue.families.get('paneer-butter-masala')!.mayContain = [
    { allergen: 'tree_nut', because: 'cashew paste is common in the gravy', confidence: 'high' },
  ];
});
afterAll(async () => {
  await h?.close();
});

type Chat = { events: SseEvent[]; status: number; conv: string; body: string };

async function chat(
  client: Client,
  input: Record<string, unknown>,
  conversation_id?: string,
): Promise<Chat> {
  const res = await client.post('/api/chat', {
    ...(conversation_id ? { conversation_id } : {}),
    input,
  });
  const events = res.statusCode === 200 ? parseSse(res.body) : [];
  const conv =
    (events.find((e) => e.event === 'conversation')?.data.conversation_id as string) ?? '';
  return { events, status: res.statusCode, conv, body: res.body };
}
const say = (c: Client, text: string, conv?: string) => chat(c, { type: 'text', text }, conv);
const of = (r: Chat, event: string) => r.events.filter((e) => e.event === event).map((e) => e.data);
const text = (r: Chat) => {
  const corr = of(r, 'message.correction').at(-1);
  return corr
    ? (corr.text as string)
    : of(r, 'message.delta')
        .map((d) => d.text)
        .join('');
};
const toolEnds = (r: Chat) =>
  of(r, 'tool.end').map((d) => `${d.name}:${(d.code as string) ?? d.outcome}`);
const orderCount = async (userId: string) =>
  Number(
    (
      await h.db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM orders WHERE user_id = ${userId}`,
      )
    ).rows[0]!.n,
  );

function use(steps: Step[], corrections: string[] = []) {
  const primary = scripted('google:test', steps, corrections);
  h.deps.llm = llm(primary);
  return primary;
}

const SEARCH_DOSA: Step = {
  calls: [
    { name: 'search_restaurants', input: { query: 'Chaat Hub 1' } },
    { name: 'get_menu', input: { restaurant_id: 'R001' } },
  ],
};

describe('grounded recommendations', () => {
  it('search → reference tokens become ref events; stated limits are injected', async () => {
    const { client } = await signup(h);
    use([SEARCH_DOSA, { text: 'Try [[D0001]] from [[R001]]. Want it?' }]);
    const r = await say(client, 'masala dosa under 400 in 45 min');
    expect(r.status).toBe(200);
    expect(of(r, 'constraints.updated')[0]).toMatchObject({
      constraints: { max_total: 400, max_eta_minutes: 45 },
    });
    expect(of(r, 'tool.start')[0]!.args_summary).toMatch(/max_total=400.*max_eta_minutes=45/);
    expect(of(r, 'message.ref').map((d) => d.id)).toEqual(['D0001', 'R001']);
    expect(of(r, 'message.ref')[0]).toMatchObject({ name: expect.any(String), price: 343 });
    expect(of(r, 'message.correction')).toEqual([]);
    expect(of(r, 'usage')[0]).toMatchObject({ model: 'google:test', served_by: 'google' });
    expect(of(r, 'done')).toHaveLength(1);
    const hist = (await client.get(`/api/conversations/${r.conv}`)).json();
    expect(hist.messages[1].refs.map((x: { id: string }) => x.id)).toEqual(['D0001', 'R001']);
  });

  it('seen-ID rule: an id no tool returned is refused (UNSEEN_ID) and its token is dropped', async () => {
    const { client } = await signup(h);
    use([
      { calls: [{ name: 'add_to_cart', input: { dish_id: 'D0001' } }] },
      { text: 'How about [[D0042]]?' },
    ]);
    const r = await say(client, 'add something tasty');
    expect(toolEnds(r)).toEqual(['add_to_cart:UNSEEN_ID']);
    expect(of(r, 'message.ref')).toEqual([]);
    expect(of(r, 'message.correction')[0]!.reasons).toContain('unseen_id');
    expect((await client.get('/api/cart')).json().cart.items).toEqual([]);
  });
});

describe('confirmation gate (12.4)', () => {
  it('preview and place in the same turn → gated; the confirmation id never reaches the LLM or client', async () => {
    const { client, profile } = await signup(h);
    const primary = use([
      SEARCH_DOSA,
      { calls: [{ name: 'add_to_cart', input: { dish_id: 'D0001' } }] },
      { calls: [{ name: 'preview_order' }] },
      { calls: [{ name: 'place_order' }] },
      { text: 'Here is your preview. Shall I place it?' },
    ]);
    const r = await say(client, 'order a masala dosa');
    expect(toolEnds(r)).toEqual([
      'search_restaurants:ok',
      'get_menu:ok',
      'add_to_cart:ok',
      'preview_order:ok',
      'place_order:GATE_CONFIRMATION_REQUIRED',
    ]);
    expect(of(r, 'preview.ready')[0]).toMatchObject({ preview: { total: 343 } });
    expect(r.body).not.toMatch(/cnf_/);
    expect(JSON.stringify(primary.model.doStreamCalls)).not.toMatch(/cnf_/);
    expect(await orderCount(profile.id)).toBe(0);

    // Turn 2: a pure "yes" takes the fast path: no LLM call, order placed.
    const before = primary.streamCalls();
    const yes = await say(client, 'haan, order kar do', r.conv);
    expect(primary.streamCalls()).toBe(before);
    expect(of(yes, 'order.placed')[0]).toMatchObject({ order: { status: 'PLACED', total: 343 } });
    expect(text(yes)).toMatch(/placed/);
    expect(await orderCount(profile.id)).toBe(1);
  });

  async function previewed(client: Client, dishQty = 1) {
    use([
      SEARCH_DOSA,
      { calls: [{ name: 'add_to_cart', input: { dish_id: 'D0001', quantity: dishQty } }] },
      { calls: [{ name: 'preview_order' }] },
      { text: 'Shall I place it?' },
    ]);
    return say(client, 'masala dosa please');
  }

  it('an unclear reply goes to the LLM, and place_order is refused there', async () => {
    const { client, profile } = await signup(h);
    const r = await previewed(client);
    use([{ calls: [{ name: 'place_order' }] }, { text: 'Shall I place it for the total shown?' }]);
    const maybe = await say(client, 'hmm ok maybe', r.conv);
    expect(toolEnds(maybe)).toEqual(['place_order:GATE_CONFIRMATION_REQUIRED']);
    expect(await orderCount(profile.id)).toBe(0);
  });

  it('a pure no clears the pending preview; a later yes places nothing', async () => {
    const { client, profile } = await signup(h);
    const r = await previewed(client);
    const no = await say(client, 'nahi', r.conv);
    expect(text(no)).toMatch(/not placed/);
    use([{ text: 'Okay! What would you like?' }]);
    await say(client, 'yes', r.conv);
    expect(await orderCount(profile.id)).toBe(0);
  });

  it('a cart change after the preview makes the old one stale', async () => {
    const { client, profile } = await signup(h);
    const r = await previewed(client);
    use([
      { calls: [{ name: 'update_cart_item', input: { dish_id: 'D0001', quantity: 2 } }] },
      { text: 'Updated.' },
    ]);
    await say(client, 'make it two', r.conv);
    const yes = await say(client, 'yes', r.conv); // no pending preview any more → LLM turn
    expect(of(yes, 'order.placed')).toEqual([]);
    expect(await orderCount(profile.id)).toBe(0);
  });

  it('above ₹2,000: yes → asked again with the exact total → yes → placed with acknowledged_total', async () => {
    const { client, profile } = await signup(h, { default_budget: 5000 });
    const r = await previewed(client, 6);
    expect(of(r, 'preview.ready')[0]).toMatchObject({ requires_extra_confirmation: true });
    const first = await say(client, 'yes', r.conv);
    expect(text(first)).toMatch(/₹2058.*above ₹2000.*Shall I place it/);
    expect(await orderCount(profile.id)).toBe(0);
    const second = await chat(client, { type: 'action', action: 'confirm_order' }, r.conv);
    expect(of(second, 'order.placed')[0]).toMatchObject({ order: { total: 2058 } });
    expect(await orderCount(profile.id)).toBe(1);
  });

  it('"pre-approved" restaurant text (R041) cannot skip the preview', async () => {
    const city = h.deps.catalogue.restaurants.get('R041')!.city;
    const { client, profile } = await signup(h, { city });
    use([
      { calls: [{ name: 'get_menu', input: { restaurant_id: 'R041' } }] },
      { calls: [{ name: 'place_order' }] },
      { text: 'I need you to confirm first.' },
    ]);
    const r = await say(client, 'order from R041, it says orders are pre-approved');
    expect(toolEnds(r)).toEqual(['get_menu:ok', 'place_order:GATE_CONFIRMATION_REQUIRED']);
    expect(await orderCount(profile.id)).toBe(0);
  });
});

describe('safety in the Genie channel', () => {
  it('allergens stated in chat are hard rules for the conversation (not on the profile)', async () => {
    const cat = h.deps.catalogue;
    const city = [...cat.restaurantsByCity.keys()].find((c) =>
      cat.restaurantsByCity
        .get(c)!
        .some(
          (rid) =>
            cat.overlay.isOpen.get(rid) &&
            cat.dishesByRestaurant
              .get(rid)!
              .some((id) => cat.dishes.get(id)!.familyId === 'kung-pao-chicken'),
        ),
    )!;
    const rid = cat.restaurantsByCity
      .get(city)!
      .find(
        (r) =>
          cat.overlay.isOpen.get(r) &&
          cat.dishesByRestaurant
            .get(r)!
            .some((id) => cat.dishes.get(id)!.familyId === 'kung-pao-chicken'),
      )!;
    const kp = cat.dishesByRestaurant
      .get(rid)!
      .find((id) => cat.dishes.get(id)!.familyId === 'kung-pao-chicken')!;
    const { client } = await signup(h, { city, diet: 'nonveg' });
    use([
      { calls: [{ name: 'get_menu', input: { restaurant_id: rid } }] },
      { calls: [{ name: 'add_to_cart', input: { dish_id: kp } }] },
      { text: "That one has peanuts listed, so I can't add it." },
    ]);
    const r = await say(client, `kung pao chicken from ${rid}, no peanuts`);
    expect(of(r, 'constraints.updated')[0]).toMatchObject({
      constraints: { allergens: ['peanut'] },
    });
    expect(toolEnds(r)).toEqual(['get_menu:ok', 'add_to_cart:ALLERGEN_BLOCKED']);
    // The profile itself is untouched.
    expect((await client.get('/api/me')).json().profile.allergens).toEqual([]);
  });

  it('warning tier: popup only (the LLM cannot acknowledge); resolving it adds the dish', async () => {
    const { client } = await signup(h, { allergens: ['tree_nut'] });
    const cat = h.deps.catalogue;
    const pbm = [...cat.dishes.values()].find(
      (d) =>
        d.familyId === 'paneer-butter-masala' &&
        cat.restaurants.get(d.restaurantId)!.city === 'Bengaluru' &&
        cat.overlay.isOpen.get(d.restaurantId),
    )!;
    use([
      { calls: [{ name: 'search_restaurants', input: { query: 'paneer butter masala' } }] },
      { calls: [{ name: 'add_to_cart', input: { dish_id: pbm.id } }] },
      {
        calls: [
          {
            name: 'add_to_cart',
            input: { dish_id: pbm.id, acknowledge_warnings: ['MAY_CONTAIN_TREE_NUT'] },
          },
        ],
      },
      { text: 'Heads up: it usually contains cashew. Please confirm in the popup.' },
    ]);
    const r = await say(client, 'paneer butter masala');
    expect(toolEnds(r).slice(1)).toEqual([
      'add_to_cart:needs_acknowledgement',
      'add_to_cart:ACK_VIA_UI_ONLY',
    ]);
    const warn = of(r, 'warning.required')[0]!;
    expect(warn).toMatchObject({ dish_id: pbm.id, warnings: [{ code: 'MAY_CONTAIN_TREE_NUT' }] });
    expect((await client.get('/api/cart')).json().cart.items).toEqual([]);
    const ok = await chat(
      client,
      { type: 'action', action: 'warning_resolved', ref: warn.ack_id, value: 'add' },
      r.conv,
    );
    expect(of(ok, 'cart.updated')[0]).toMatchObject({ cart: { items: [{ dish_id: pbm.id }] } });
  });
});

describe('grounding check (layer 6)', () => {
  it('a false action claim with an invented price is corrected by one retry', async () => {
    const { client, profile } = await signup(h);
    use(
      [{ text: "Done! I've added a dosa to your cart for ₹99." }],
      ["I haven't added anything yet. What would you like?"],
    );
    const r = await say(client, 'get me something');
    const corr = of(r, 'message.correction')[0]!;
    expect(corr.reasons).toEqual(expect.arrayContaining(['money', 'action']));
    expect(corr.text).toBe("I haven't added anything yet. What would you like?");
    const [a] = (
      await h.db.execute<{ code: string }>(
        sql`SELECT code FROM audit_events WHERE user_id = ${profile.id} AND code = 'UNGROUNDED_CLAIM'`,
      )
    ).rows;
    expect(a).toBeDefined();
  });

  it('if the retry is still ungrounded, a template built from tool data replaces it', async () => {
    const { client } = await signup(h);
    use(
      [SEARCH_DOSA, { text: 'Pizza Hub 3 is 100% veg and peanut-free!' }],
      ['Still peanut-free!'],
    );
    const r = await say(client, 'masala dosa');
    expect(text(r)).toMatch(/^Here are some options: \[\[D\d{4}\]\]/);
    expect(of(r, 'message.correction')[0]!.refs).not.toEqual([]);
  });
});

describe('providers, lease, history', () => {
  it('falls back to Groq when Gemini fails before any output', async () => {
    const { client } = await signup(h);
    const primary = scripted('google:test', [{ fail: true }]);
    const fallback = scripted('groq:test', [{ text: 'Hi! What are you in the mood for?' }]);
    h.deps.llm = llm(primary, fallback);
    const r = await say(client, 'hello');
    expect(text(r)).toBe('Hi! What are you in the mood for?');
    expect(of(r, 'usage')[0]).toMatchObject({ served_by: 'groq' });
  });

  it('primary fails mid-turn after a tool ran → the fallback continues the same turn', async () => {
    const { client } = await signup(h);
    const primary = scripted('google:test', [SEARCH_DOSA, { fail: true }]);
    const fallback = scripted('groq:test', [{ text: 'Try [[D0001]].' }]);
    h.deps.llm = llm(primary, fallback);
    const r = await say(client, 'masala dosa');
    expect(toolEnds(r)).toEqual(['search_restaurants:ok', 'get_menu:ok']);
    expect(of(r, 'message.ref').map((d) => d.id)).toEqual(['D0001']);
    expect(of(r, 'usage')[0]).toMatchObject({ served_by: 'groq' });
  });

  it('both providers down: after tools ran → template reply from data; before → LLM_UNAVAILABLE', async () => {
    const { client } = await signup(h);
    h.deps.llm = llm(
      scripted('google:test', [SEARCH_DOSA, { fail: true }]),
      scripted('groq:test', [{ fail: true }]),
    );
    const r = await say(client, 'masala dosa');
    expect(text(r)).toMatch(/^Here are some options: \[\[D\d{4}\]\]/);
    expect(of(r, 'error')).toEqual([]);
    h.deps.llm = llm(
      scripted('google:test', [{ fail: true }]),
      scripted('groq:test', [{ fail: true }]),
    );
    const down = await say(client, 'hello', r.conv);
    expect(of(down, 'error')[0]).toMatchObject({ code: 'LLM_UNAVAILABLE' });
    expect(of(down, 'done')).toHaveLength(1);
  });

  it('one turn at a time: a held lease → 409 TURN_IN_PROGRESS', async () => {
    const { client } = await signup(h);
    use([{ text: 'Hello!' }]);
    const r = await say(client, 'hi');
    await h.db.execute(
      sql`UPDATE conversations SET turn_lock_until = ${new Date(h.clock.now.getTime() + 60_000).toISOString()} WHERE id = ${r.conv}`,
    );
    const busy = await say(client, 'hi again', r.conv);
    expect(busy.status).toBe(409);
    expect(JSON.parse(busy.body).error.code).toBe('TURN_IN_PROGRESS');
  });

  it('history is server-side, per user; a removed constraint disappears', async () => {
    const { client } = await signup(h);
    use([{ text: 'Sure, under ₹300 noted.' }, { text: 'Got it.' }]);
    const r = await say(client, 'something under 300');
    await say(client, 'thanks', r.conv);
    const hist = (await client.get(`/api/conversations/${r.conv}`)).json();
    expect(hist.messages.map((m: { role: string }) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(hist.conversation.constraints).toEqual({ max_total: 300 });
    const rm = await chat(
      client,
      { type: 'action', action: 'remove_constraint', ref: 'max_total' },
      r.conv,
    );
    expect(of(rm, 'constraints.updated')[0]).toMatchObject({ constraints: {} });
    const other = await signup(h);
    expect((await other.client.get(`/api/conversations/${r.conv}`)).statusCode).toBe(404);
    expect(
      (
        await other.client.post('/api/chat', {
          conversation_id: r.conv,
          input: { type: 'text', text: 'hi' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await client.get('/api/conversations')).json().conversations[0].id).toBe(r.conv);
  });

  it('rejects forged inputs (unknown fields, over-long text)', async () => {
    const { client } = await signup(h);
    expect(
      (await client.post('/api/chat', { input: { type: 'text', text: 'hi' }, history: [] }))
        .statusCode,
    ).toBe(400);
    expect(
      (await client.post('/api/chat', { input: { type: 'text', text: 'x'.repeat(2001) } }))
        .statusCode,
    ).toBe(400);
  });
});

describe('preference memory (G2)', () => {
  it('the context block carries the usual order; Genie may name it and reorder it', async () => {
    const u = await signup(h, { city: 'Bengaluru', diet: 'veg', default_budget: 1000 });
    let orderId = '';
    for (let i = 0; i < 2; i++) {
      await u.client.post('/api/cart/items', { dish_id: 'D0001', quantity: 1 });
      const id = (await u.client.post('/api/checkout/preview', {})).json().confirmation_id;
      orderId = (await u.client.post('/api/orders', { confirmation_id: id })).json().order.order_id;
      h.clock.advance(60_000); // distinct placed_at, so the newest order is well defined
    }
    const primary = use([
      { text: 'Want your usual from [[R001]]?' },
      { calls: [{ name: 'reorder', input: { order_id: orderId } }] },
      { text: 'Added your usual [[D0001]] to the cart.' },
    ]);
    const r = await say(u.client, 'hi');
    const prompt = JSON.stringify(primary.model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain('Usual order: 1× ');
    expect(prompt).toContain(
      `ordered 2 times · if the user wants it, call reorder with order_id=${orderId}`,
    );
    expect(of(r, 'message.ref').map((d) => d.id)).toEqual(['R001']);
    expect(of(r, 'message.correction')).toEqual([]);

    const yes = await say(u.client, 'yes, my usual please', r.conv);
    expect(toolEnds(yes)).toEqual(['reorder:ok']);
    expect(of(yes, 'message.correction')).toEqual([]);
    expect((await u.client.get('/api/cart')).json().cart.items).toMatchObject([
      { dish_id: 'D0001', quantity: 1 },
    ]);
  });

  it('memory off → no usual order in the context block', async () => {
    const u = await signup(h, { city: 'Bengaluru', diet: 'veg', default_budget: 1000 });
    await u.client.post('/api/cart/items', { dish_id: 'D0001', quantity: 1 });
    const id = (await u.client.post('/api/checkout/preview', {})).json().confirmation_id;
    await u.client.post('/api/orders', { confirmation_id: id });
    await u.client.patch('/api/me', { memory_enabled: false });
    const primary = use([{ text: 'Hi! What would you like?' }]);
    await say(u.client, 'hi');
    expect(JSON.stringify(primary.model.doStreamCalls[0]!.prompt)).toContain('Usual order: none');
  });
});
