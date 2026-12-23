import { describe, expect, it } from 'vitest';
import { compactForLlm, genieTools, leanSchema } from '../../apps/server/src/genie/llm-view.js';
import { toolList } from '../../apps/server/src/mcp/tools.js';
import { getMenu } from '../../apps/server/src/modules/catalogue/menu.js';
import { search, SearchInputSchema } from '../../apps/server/src/modules/search/search.js';
import { testDeps, testProfile } from '../helpers/catalogue.js';

const tokens = (v: unknown) => Math.round(JSON.stringify(v).length / 4);

describe('lean tool definitions for the Genie LLM', () => {
  it('drops validation-only keywords, keeps what the model needs', () => {
    const full = toolList().find((t) => t.name === 'search_restaurants')!.inputSchema;
    const lean = JSON.stringify(leanSchema(full));
    for (const k of ['$schema', '9007199254740991', 'pattern', 'maxLength'])
      expect(lean).not.toContain(k);
    for (const k of ['"enum"', 'extra_spicy', 'max_total', '"additionalProperties":false'])
      expect(lean).toContain(k);
    expect(tokens(leanSchema(full))).toBeLessThan(tokens(full) * 0.75);
  });

  it('offers tools by state: no profile/cart reads; place_order only after an earlier preview', () => {
    const names = (s: Parameters<typeof genieTools>[0]) => Object.keys(genieTools(s)).sort();
    const base = names({ confirmablePreview: false, hasOrders: false });
    expect(base).not.toContain('get_profile');
    expect(base).not.toContain('view_cart');
    expect(base).not.toContain('place_order');
    expect(base).not.toContain('track_order');
    expect(base).toContain('preview_order');
    expect(names({ confirmablePreview: true, hasOrders: true })).toEqual(
      expect.arrayContaining(['place_order', 'track_order', 'cancel_order', 'reorder']),
    );
  });

  it('is much smaller than the MCP tool list', () => {
    const all = genieTools({ confirmablePreview: true, hasOrders: true });
    const lean = Object.entries(all).map(([n, t]) => ({
      n,
      d: t.description,
      s: (t.inputSchema as { jsonSchema: unknown }).jsonSchema,
    }));
    const full = toolList().map((t) => ({ n: t.name, d: t.description, s: t.inputSchema }));
    expect(tokens(lean)).toBeLessThan(tokens(full) * 0.6);
  });
});

describe('compact tool results', () => {
  const deps = testDeps();

  it('menu: every dish keeps id, price, ETA and its verdict with reason, at a fraction of the size', () => {
    const profile = testProfile('Bengaluru', 'veg', ['peanut']);
    const full = { ok: true, ...getMenu(deps, profile, 'R001') };
    const lean = compactForLlm('get_menu', full) as { dishes: string[]; restaurant: string };
    expect(lean.dishes).toHaveLength(full.dishes.length);
    for (const [i, d] of full.dishes.entries()) {
      expect(lean.dishes[i]).toContain(`${d.id} ${d.name} ₹${d.price}`);
      expect(lean.dishes[i]).toContain(`${d.eta_minutes} min`);
    }
    const blocked = full.dishes.findIndex((d) => d.for_you.status === 'blocked');
    expect(lean.dishes[blocked]).toMatch(/blocked: .+/);
    expect(lean.restaurant).toMatch(/^R001 .* (open|CLOSED)/);
    expect(tokens(lean)).toBeLessThan(tokens(full) * 0.5);
  });

  it('search: ids, prices, ETAs and sizes survive; the echo and zero counters go', () => {
    const profile = testProfile('Bengaluru', 'veg');
    const full = search(deps, profile, SearchInputSchema.parse({ query: 'masala dosa', limit: 5 }));
    const lean = compactForLlm('search_restaurants', full) as {
      results: Array<{ restaurant: string; dishes: string[] }>;
    };
    const text = JSON.stringify(lean);
    for (const r of full.results) {
      expect(text).toContain(r.restaurant.id);
      for (const d of r.dishes) {
        expect(text).toContain(`${d.id} ${d.name} ₹${d.price}`);
        for (const s of d.sizes ?? []) expect(text).toContain(`${s.dish_id} ₹${s.price}`);
      }
    }
    expect(text).not.toContain('"applied"');
    expect(tokens(lean)).toBeLessThan(tokens(full) * 0.8);
  });

  it('errors and needs_acknowledgement pass through untouched', () => {
    const err = {
      ok: false,
      error: { code: 'DIET_BLOCKED', message: 'x', details: { safe_alternatives: [] } },
    };
    expect(compactForLlm('add_to_cart', err)).toBe(err);
    const ack = {
      ok: false,
      status: 'needs_acknowledgement',
      warnings: [{ code: 'MAY_CONTAIN_TREE_NUT' }],
    };
    expect(compactForLlm('add_to_cart', ack)).toBe(ack);
  });
});
