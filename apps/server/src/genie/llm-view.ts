// What the Genie LLM sees (token budget, PLAN.md 12.9). The server still validates every call with the
// full strict schemas and keeps full results for events, grounding and seen ids; only the model's copy
// is trimmed. External MCP clients are unaffected.
import { jsonSchema, tool, type ToolSet } from 'ai';
import { toolList } from '../mcp/tools.js';

// Rules live in the system prompt, so the model only needs a few words per tool.
const SHORT: Record<string, string> = {
  search_restaurants:
    "Find dishes in the user's city that fit their profile. Pass every known filter.",
  get_menu: "A restaurant's menu with each dish's fit for this user.",
  get_dish_info: 'Details, sizes and listed allergens for one dish.',
  add_to_cart: 'Add a dish to the cart.',
  update_cart_item: 'Change quantity (0 removes) or swap to another dish/size.',
  clear_cart: 'Empty the cart.',
  preview_order: 'Final total, ETA and address for the cart. Then wait for the user.',
  place_order: 'Place the previewed order. Only after the user said yes to it.',
  track_order: 'Order status; latest order if no id.',
  cancel_order: 'Cancel an order the user asked to cancel.',
  reorder: 'Put a past order (default latest) back in the cart.',
};
// Validation-only keywords: the server enforces them and explains failures.
const DROP = new Set([
  '$schema',
  'maximum',
  'exclusiveMinimum',
  'maxLength',
  'maxItems',
  'pattern',
  'format',
]);

export function leanSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(leanSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (DROP.has(k)) continue;
    if (k === 'minimum' && v === 0) continue;
    out[k] =
      k === 'properties'
        ? Object.fromEntries(Object.entries(v as object).map(([p, s]) => [p, leanSchema(s)]))
        : leanSchema(v);
  }
  return out;
}

export type ToolState = { confirmablePreview: boolean; hasOrders: boolean };

/** Tools offered this turn. The context block already has profile and cart; place_order only makes
 *  sense with a preview from an earlier turn; order tools only once there is an order. */
export function genieTools(s: ToolState): ToolSet {
  const offered = toolList().filter((t) => {
    if (t.name === 'get_profile' || t.name === 'view_cart') return false;
    if (t.name === 'place_order') return s.confirmablePreview;
    if (['track_order', 'cancel_order', 'reorder'].includes(t.name)) return s.hasOrders;
    return true;
  });
  return Object.fromEntries(
    offered.map((t) => [
      t.name,
      tool({
        description: SHORT[t.name] ?? t.description,
        inputSchema: jsonSchema(
          (t.name === 'place_order'
            ? { type: 'object', properties: {}, additionalProperties: false }
            : leanSchema(t.inputSchema)) as object,
        ),
      }),
    ]),
  );
}

type Rec = Record<string, unknown>;

/** Compact copy of a tool result for the model: ids, names, prices, ETAs and verdicts stay. */
export function compactForLlm(name: string, result: Rec): unknown {
  if (!result.ok) return result;
  if (name === 'search_restaurants') return compactSearch(result);
  if (name === 'get_menu') return compactMenu(result);
  if (result.cart) return { ...result, cart: compactCart(result.cart as Rec) };
  return result;
}

function compactSearch(r: Rec) {
  const { hidden, results, ...rest } = r;
  delete rest.applied; // the model knows what it asked for
  const nonZero = Object.fromEntries(
    Object.entries((hidden as Record<string, number>) ?? {}).filter(([, n]) => n > 0),
  );
  return {
    ...rest,
    ...(Object.keys(nonZero).length ? { hidden: nonZero } : {}),
    results: ((results as Rec[]) ?? []).map((x) => {
      const rest = x.restaurant as Rec;
      return {
        restaurant: `${rest.id} ${rest.name} · ${rest.cuisine} · ★${rest.rating}${rest.is_open === false ? ' · CLOSED' : ''}`,
        dishes: (x.dishes as Rec[]).map((d) => {
          const sizes = ((d.sizes as Rec[]) ?? [])
            .map((s) => `${s.size} ${s.dish_id} ₹${s.price}`)
            .join(', ');
          const extra = Object.entries(d)
            .filter(
              ([k]) =>
                ![
                  'id',
                  'name',
                  'price',
                  'spice',
                  'veg_type',
                  'eta_minutes',
                  'rating',
                  'sizes',
                ].includes(k),
            )
            .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
          return [
            `${d.id} ${d.name} ₹${d.price} · ${d.eta_minutes} min · spice ${d.spice}`,
            sizes && `sizes: ${sizes}`,
            ...extra,
          ]
            .filter(Boolean)
            .join(' · ');
        }),
      };
    }),
  };
}

function compactMenu(r: Rec) {
  const rest = r.restaurant as Rec;
  const about = typeof rest.about === 'string' ? rest.about.slice(0, 200) : undefined;
  return {
    ok: true,
    restaurant: `${rest.id} ${rest.name} · ${rest.cuisine} · ★${rest.rating} · ${rest.is_open ? 'open' : 'CLOSED'} · ${rest.hours} · ${rest.delivers_to_you ? 'delivers to you' : 'does NOT deliver to you'}`,
    ...(about ? { about } : {}),
    dishes: ((r.dishes as Rec[]) ?? []).map((d) => {
      const fy = d.for_you as Rec;
      const notes = (fy.notes as string[] | undefined) ?? [];
      const verdict =
        fy.status === 'ok'
          ? 'ok'
          : `${String(fy.status)}${notes.length ? `: ${notes.join('; ')}` : ''}`;
      const allergens = (d.allergens as string[]).length
        ? ` · allergens ${(d.allergens as string[]).join('/')}`
        : '';
      return `${d.id} ${d.name} ₹${d.price} · ${d.eta_minutes} min · spice ${d.spice}${allergens} · ${verdict}`;
    }),
    allergen_note: r.allergen_note,
    ...(r.notes ? { notes: r.notes } : {}),
  };
}

function compactCart(c: Rec) {
  const items = ((c.items as Rec[]) ?? []).map((i) => {
    const sizes = ((i.other_sizes as Rec[]) ?? [])
      .map((s) => `${s.size} ${s.dish_id} ₹${s.price}`)
      .join(', ');
    return `${i.quantity}× ${i.dish_id} ${i.name} ₹${i.unit_price}${sizes ? ` · other sizes: ${sizes}` : ''}`;
  });
  return {
    restaurant: (c.restaurant as Rec | null)?.id ?? null,
    items,
    total: c.total,
    eta_minutes: c.eta_minutes,
    version: c.version,
  };
}
