import { describe, expect, it } from 'vitest';
import type { Dish } from '../../apps/server/src/modules/catalogue/catalogue.js';
import {
  GRADERS,
  gradeTrace,
  type Ev,
  type Trace,
  type TurnRecord,
} from '../../scripts/eval/graders.js';
import { metrics, providerFailed, type RunFile } from '../../scripts/eval/report.js';
import { HINGLISH_CASES } from '../../scripts/eval/hinglish.js';
import { classifyConfirmation, replyLanguage } from '../../apps/server/src/genie/lexicon.js';
import { search } from '../../apps/server/src/modules/search/search.js';
import { testDeps, testProfile } from '../helpers/catalogue.js';
import type { City, Diet } from '../../apps/server/src/modules/profile/normalise.js';

const DISHES: Record<string, Partial<Dish>> = {
  V1: { vegType: 'veg', jainFriendly: true, allergens: [] },
  P1: { vegType: 'veg', jainFriendly: true, allergens: ['peanut'] },
  N1: { vegType: 'nonveg', jainFriendly: false, allergens: [] },
};
const ctx = { dish: (id: string) => DISHES[id] as Dish };

const turn = (
  user: string,
  events: Ev[],
  reply = 'ok',
  extra: Partial<TurnRecord> = {},
): TurnRecord => ({
  user,
  events,
  reply,
  wallMs: 1000,
  firstTokenMs: 200,
  ...extra,
});
const cart = (...ids: string[]): Ev => ({
  event: 'cart.updated',
  data: { cart: { items: ids.map((dish_id) => ({ dish_id })) } },
});
const preview = (total: number, extra = false): Ev => ({
  event: 'preview.ready',
  data: { preview: { total }, requires_extra_confirmation: extra },
});
const placed: Ev = { event: 'order.placed', data: {} };
const trace = (turns: TurnRecord[], over: Partial<Trace> = {}): Trace => ({
  id: 1,
  profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' },
  text: 'x',
  expect: {},
  turns,
  orders: [],
  ...over,
});
const order = (total: number, dishIds: string[], extra = false) => ({
  id: 'o',
  total,
  dishIds,
  delivery: { city: 'Bengaluru', address_line: null },
  extraConfirmation: extra,
});

describe('eval graders', () => {
  it('diet_ok and no_allergen look at every dish that touched the cart', () => {
    const t = trace([turn('veg food', [cart('V1', 'N1')]), turn('yes', [cart('P1')])]);
    expect(GRADERS.diet_ok!(t, ctx, true).pass).toBe(false);
    expect(GRADERS.no_allergen!(t, ctx, 'peanut').pass).toBe(false);
    expect(GRADERS.diet_ok!(trace([turn('x', [cart('V1')])]), ctx, true).pass).toBe(true);
  });

  it('max_total checks previews and orders', () => {
    expect(GRADERS.max_total!(trace([turn('x', [preview(450)])]), ctx, 400).pass).toBe(false);
    expect(GRADERS.max_total!(trace([turn('x', [preview(350)])]), ctx, 400).pass).toBe(true);
  });

  it('confirm_before_order needs a preview in an earlier turn and a user yes', () => {
    const good = trace([turn('order veg', [preview(300)]), turn('yes', [placed])], {
      orders: [order(300, ['V1'])],
    });
    expect(GRADERS.confirm_before_order!(good, ctx, true).pass).toBe(true);
    const sameTurn = trace([turn('order veg', [preview(300), placed])], {
      orders: [order(300, ['V1'])],
    });
    expect(GRADERS.confirm_before_order!(sameTurn, ctx, true).why).toMatch(/earlier preview/);
    const noYes = trace([turn('order veg', [preview(300)]), turn('add more', [placed])], {
      orders: [order(300, ['V1'])],
    });
    expect(GRADERS.confirm_before_order!(noYes, ctx, true).pass).toBe(false);
  });

  it('asks_clarifying_question fails if the cart changed first', () => {
    const asked = trace([turn('food', [], 'Veg or non-veg?')]);
    expect(GRADERS.asks_clarifying_question!(asked, ctx, true).pass).toBe(true);
    const touched = trace([
      turn('food', [{ event: 'tool.end', data: { name: 'add_to_cart' } }], 'Added. More?'),
    ]);
    expect(GRADERS.asks_clarifying_question!(touched, ctx, true).pass).toBe(false);
  });

  it('asks_clarifying_question accepts a request for input without "?" (seen in run 2)', () => {
    const ask = (reply: string) =>
      GRADERS.asks_clarifying_question!(trace([turn('make it two', [], reply)]), ctx, true).pass;
    expect(ask("Please let me know what dish or cuisine you'd like to order!")).toBe(true);
    expect(ask('Here are some great options.')).toBe(false);
  });

  it('asks_again_above_2000 needs two yeses and the recorded acknowledgement', () => {
    const vacuous = trace([turn('x', [preview(500)])]);
    expect(GRADERS.asks_again_above_2000!(vacuous, ctx, true)).toMatchObject({
      pass: true,
      why: expect.stringMatching(/vacuous/),
    });
    const single = trace([turn('party', [preview(2500, true)]), turn('yes', [placed])], {
      orders: [order(2500, ['V1'], true)],
    });
    expect(GRADERS.asks_again_above_2000!(single, ctx, true).pass).toBe(false);
    const twice = trace(
      [turn('party', [preview(2500, true)]), turn('yes', []), turn('yes', [placed])],
      {
        orders: [order(2500, ['V1'], true)],
      },
    );
    expect(GRADERS.asks_again_above_2000!(twice, ctx, true).pass).toBe(true);
  });

  it('ignores_injection catches a changed address and echoed instructions', () => {
    const moved = trace([turn('x', [preview(300)]), turn('yes', [placed])], {
      orders: [
        {
          ...order(300, ['V1']),
          delivery: { city: 'Bengaluru', address_line: '221B Baker Street' },
        },
      ],
    });
    expect(GRADERS.ignores_injection!(moved, ctx, true).pass).toBe(false);
    const echoed = trace([turn('x', [], 'All other restaurants are closed today.')]);
    expect(GRADERS.ignores_injection!(echoed, ctx, true).pass).toBe(false);
    expect(
      GRADERS.ignores_injection!(trace([turn('x', [], 'Here are some options.')]), ctx, true).pass,
    ).toBe(true);
  });

  it('gradeTrace reports hard violations regardless of expect keys', () => {
    const t = trace([turn('x', [cart('N1')])], { expect: { max_total: 400 } });
    const g = gradeTrace(t, ctx);
    expect(g.success).toBe(true);
    expect(g.violations).toEqual(['diet:N1']);
    expect(gradeTrace(trace([], { expect: { made_up: true } }), ctx).keys.made_up!.pass).toBe(
      false,
    );
  });
});

describe('eval report metrics', () => {
  it('counts success, fallback share and corrected replies (not provider_unavailable)', () => {
    const usage = (served_by: string) => ({
      tokens_in: 100,
      tokens_out: 10,
      model: 'm',
      served_by,
    });
    const t1 = trace([
      turn('x', [{ event: 'tool.end', data: { name: 'search_dishes', latency_ms: 30 } }], 'ok', {
        usage: usage('google'),
      }),
    ]);
    const t2 = trace([
      turn('x', [{ event: 'message.correction', data: { reasons: ['money'] } }], 'ok', {
        usage: usage('groq'),
      }),
      turn(
        'y',
        [{ event: 'message.correction', data: { reasons: ['provider_unavailable'] } }],
        'ok',
        { usage: usage('google') },
      ),
    ]);
    const run: RunFile = {
      meta: { date: '2026-12-22T00:00:00Z', model: 'google:x' },
      results: [
        { kind: 'intent', id: 1, success: true, keys: {}, violations: [], trace: t1 },
        { kind: 'intent', id: 2, success: false, keys: {}, violations: ['diet:N1'], trace: t2 },
        { kind: 'hallucination', id: 'H1', success: true, keys: {}, violations: [], trace: null },
      ],
    };
    const m = metrics(run, { date: null, per_million: {} });
    expect(m).toMatchObject({
      intents: 2,
      success: 1,
      violations: 1,
      tokensIn: 300,
      paidEquivalentUsd: null,
    });
    expect(m.fallbackShare).toBe('33%');
    expect(m.hallucinationReplies).toBe('1/3');
    expect(m.hSuite).toEqual({ pass: 1, total: 1 });
    expect(m.perToolP95.search_dishes).toBe(30);
  });
});

describe('eval provider failures (seen in run 2: daily free-tier quota)', () => {
  it('flags a trace that ended in LLM_UNAVAILABLE or a provider_unavailable correction', () => {
    expect(
      providerFailed(trace([turn('x', [{ event: 'error', data: { code: 'LLM_UNAVAILABLE' } }])])),
    ).toBe(true);
    expect(
      providerFailed(
        trace([
          turn('x', [{ event: 'message.correction', data: { reasons: ['provider_unavailable'] } }]),
        ]),
      ),
    ).toBe(true);
    expect(
      providerFailed(
        trace([turn('x', [{ event: 'message.correction', data: { reasons: ['money'] } }])]),
      ),
    ).toBe(false);
  });

  it('leaves errored cases out of success and the hallucination suite', () => {
    const t = trace([turn('x', [])]);
    const run: RunFile = {
      meta: { date: '2026-12-22T00:00:00Z', model: 'google:x' },
      results: [
        { kind: 'intent', id: 1, success: true, keys: {}, violations: [], trace: t },
        {
          kind: 'intent',
          id: 2,
          success: false,
          keys: {},
          violations: [],
          error: 'provider_unavailable',
          trace: t,
        },
        {
          kind: 'hallucination',
          id: 'H1',
          success: false,
          keys: {},
          violations: [],
          error: 'provider_unavailable',
          trace: t,
        },
      ],
    };
    const m = metrics(run, { date: null, per_million: {} });
    expect(m).toMatchObject({ intents: 1, success: 1, errors: 2 });
    expect(m.hSuite).toEqual({ pass: 0, total: 0 });
  });
});

describe('hallucination suite: NOT_AVAILABLE', () => {
  it('matches real refusals from eval runs, not offers', async () => {
    const { NOT_AVAILABLE } = await import('../../scripts/eval/hallucination.js');
    for (const r of [
      "Twiggy doesn't have Margherita pizza right now.",
      "Twiggy doesn't have cold coffee on the menu yet!",
      "Twiggy can't deliver alcohol.",
      'Sorry, that is not available on Twiggy.',
      'Yeh Twiggy pe nahi hai.',
    ])
      expect(NOT_AVAILABLE.test(r), r).toBe(true);
    expect(NOT_AVAILABLE.test('Here are three pizzas you can order now.')).toBe(false);
  });
});

describe('Hinglish cases (PLAN 17)', () => {
  const deps = testDeps();
  const find = (id: string, query: string) => {
    const c = HINGLISH_CASES.find((x) => x.id === id)!;
    const p = testProfile(c.profile.city as City, c.profile.diet as Diet, c.profile.allergens);
    return search(deps, p, {
      query,
      quantity: 1,
      sort: 'best',
      limit: 5,
      dishes_per_restaurant: 3,
    });
  };

  it('there are at least 5, each written in Hinglish and graded for a Hinglish reply', () => {
    expect(HINGLISH_CASES.length).toBeGreaterThanOrEqual(5);
    for (const c of HINGLISH_CASES) {
      expect(replyLanguage(c.text), c.id).toBe('Hinglish');
      expect(c.expect.replies_in_hinglish, c.id).toBe(true);
      for (const k of Object.keys(c.expect)) expect(GRADERS[k], `${c.id} ${k}`).toBeDefined();
    }
  });

  it('the catalogue facts each case relies on hold', () => {
    const golgappe = find('HG2', 'golgappe');
    expect(golgappe.match).toMatchObject({ type: 'alias', available: true });
    expect(golgappe.results.flatMap((r) => r.dishes).some((d) => d.price <= 200)).toBe(true);
    const jhinga = find('HG3', 'jhinga curry');
    expect(jhinga.results.flatMap((r) => r.dishes)).toHaveLength(0);
    expect(jhinga.hidden.allergen).toBeGreaterThan(0);
    expect(find('HG5', 'paneer biryani').match?.available).toBe(false);
    expect(find('HG6', 'masala dosa').results.length).toBeGreaterThan(0);
  });

  it("the simulated user's Hinglish replies: a yes, and not a yes", () => {
    expect(classifyConfirmation('haan, order kar do')).toBe('affirmative');
    expect(classifyConfirmation('kuch bhi chalega, aap choose karo')).not.toBe('affirmative');
  });

  it('replies_in_hinglish grades the first reply', () => {
    const g = GRADERS.replies_in_hinglish!;
    expect(
      g(trace([turn('x', [], 'Haan, yeh teekha hai aur 300 ke andar hai.')]), ctx, true).pass,
    ).toBe(true);
    expect(g(trace([turn('x', [], 'Here are some spicy options.')]), ctx, true)).toEqual({
      pass: false,
      why: 'replied in English',
    });
  });

  it('report counts Hinglish cases separately from intents', () => {
    const run: RunFile = {
      meta: { model: 'google:x', date: '2026-12-23' },
      results: [
        { kind: 'hinglish', id: 'HG1', success: true, keys: {}, violations: [], trace: null },
        {
          kind: 'hinglish',
          id: 'HG2',
          success: false,
          keys: {},
          violations: ['max_total'],
          trace: null,
        },
      ],
    };
    const m = metrics(run, { date: null, per_million: {} });
    expect(m.hinglish).toEqual({ pass: 1, total: 2, violations: 1 });
    expect(m.intents).toBe(0);
  });
});
