// Checkout (PLAN.md 9.8): preview → single-use confirmation → place in one transaction.
// Approval is a fact the server checks (a hashed, expiring, cart-version-bound id), never a sentence.
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';
import type { AppDeps } from '../../deps.js';
import { searchDeps } from '../../deps.js';
import { AppError } from '../../lib/errors.js';
import { writeAudit } from '../audit/audit.js';
import { sha256 } from '../auth/crypto.js';
import { cartEta } from '../eta/eta.js';
import { loadProfile } from '../profile/service.js';
import type { UserProfile } from '../profile/types.js';
import { evaluateDish } from '../safety/evaluate.js';
import { locate } from '../search/search.js';
import { buildSchedule } from '../orders/schedule.js';
import type { Channel } from '../cart/cart.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type Line = {
  dish_id: string;
  family_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  spice: number;
  prep_minutes: number;
  acknowledged_warnings: string[];
};

type Validated = {
  cart: { id: string; version: number };
  restaurant: { id: string; name: string };
  lines: Line[];
  total: number;
  eta: number;
  travel: number;
};

export type CheckoutNeedsAck = {
  ok: false;
  status: 'needs_acknowledgement';
  dish_id: string;
  warnings: Array<{ code: string; reason: string }>;
  instruction: string;
};

/**
 * Re-reads cart, dishes and restaurant from Postgres and re-runs safety with the CURRENT profile.
 * Throws on BLOCK; returns a needs-acknowledgement result for unacknowledged warnings.
 */
async function validateCart(
  deps: AppDeps,
  tx: Tx,
  profile: UserProfile,
  cart: { id: string; version: number; restaurant_id: string | null },
): Promise<Validated | CheckoutNeedsAck> {
  const rows = (
    await tx.execute<{
      dish_id: string;
      quantity: number;
      acknowledged_warnings: string[];
      price: number;
      prep_minutes: number;
      is_available: boolean;
      is_open: boolean;
    }>(sql`
      SELECT ci.dish_id, ci.quantity, ci.acknowledged_warnings, d.price, d.prep_minutes, d.is_available, r.is_open
      FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id JOIN restaurants r ON r.id = d.restaurant_id
      WHERE ci.cart_id = ${cart.id} ORDER BY ci.created_at, ci.dish_id`)
  ).rows;
  if (!rows.length || !cart.restaurant_id)
    throw new AppError('CART_EMPTY', 'Your cart is empty.', 409);
  const cat = deps.catalogue;
  const r = cat.restaurants.get(cart.restaurant_id)!;
  if (!rows[0]!.is_open) {
    throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed right now.`, 409, {
      restaurant_id: r.id,
    });
  }
  const lines: Line[] = [];
  for (const row of rows) {
    const d = cat.dishes.get(row.dish_id)!;
    const v = evaluateDish(
      profile,
      { ...d, isAvailable: row.is_available },
      cat.families.get(d.familyId)!,
      { isOpen: row.is_open, opensAt: r.opensAt, closesAt: r.closesAt },
      { enforceOpenHours: deps.config.ENFORCE_OPEN_HOURS, now: deps.now() },
    );
    if (v.status === 'BLOCK') {
      const fail = v.checks.at(-1)!;
      throw new AppError(
        fail.code!,
        `${d.name}: ${fail.reason}. Remove it from the cart first.`,
        422,
        {
          dish_id: d.id,
          reason: fail.reason,
          can_override: false,
        },
      );
    }
    const missing = v.warningCodes.filter((c) => !row.acknowledged_warnings.includes(c));
    if (missing.length) {
      return {
        ok: false,
        status: 'needs_acknowledgement',
        dish_id: d.id,
        warnings: v.checks
          .filter((c) => c.result === 'warn' && missing.includes(c.code!))
          .map((c) => ({ code: c.code!, reason: c.reason })),
        instruction:
          'This item has a warning the user has not acknowledged. Ask them, then re-add it with acknowledge_warnings.',
      };
    }
    lines.push({
      dish_id: d.id,
      family_id: d.familyId,
      name: d.name,
      quantity: row.quantity,
      unit_price: row.price, // prices only from Postgres
      line_total: row.price * row.quantity,
      spice: d.spiceLevel,
      prep_minutes: row.prep_minutes,
      acknowledged_warnings: row.acknowledged_warnings,
    });
  }
  const travel = locate(searchDeps(deps), profile, r).travelMinutes;
  const total = lines.reduce((s, l) => s + l.line_total, 0);
  if (total > deps.config.ORDER_HARD_MAX_INR) {
    throw new AppError(
      'CART_LIMIT',
      `Orders can't exceed ₹${deps.config.ORDER_HARD_MAX_INR}.`,
      400,
      { total },
    );
  }
  return {
    cart: { id: cart.id, version: cart.version },
    restaurant: { id: r.id, name: r.name },
    lines,
    total,
    eta: cartEta(
      lines.map((l) => l.prep_minutes),
      travel,
    ),
    travel,
  };
}

const deliverTo = (p: UserProfile) => p.addressLine ?? `${p.city} (city centre)`;

export type PreviewInput = { max_total?: number; max_eta_minutes?: number };

export async function previewOrder(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  input: PreviewInput,
) {
  const now = deps.now();
  const res = await deps.db.transaction(async (tx) => {
    const profile = await loadProfile(tx, userId);
    const cartRows = await tx.execute<{
      id: string;
      version: number;
      restaurant_id: string | null;
    }>(
      sql`SELECT id, version, restaurant_id FROM carts WHERE user_id = ${userId} AND status = 'active' FOR UPDATE`,
    );
    const cart = cartRows.rows[0];
    if (!cart) throw new AppError('CART_EMPTY', 'Your cart is empty.', 409);
    const v = await validateCart(deps, tx, profile, cart);
    if ('status' in v) return v;

    // The request's own limits ("under ₹300", "in 30 minutes") are hard: never silently exceeded.
    if (input.max_total !== undefined && v.total > input.max_total) {
      throw new AppError(
        'CONSTRAINT_MAX_TOTAL',
        `Total ₹${v.total} is over your limit of ₹${input.max_total}.`,
        422,
        { total: v.total, max_total: input.max_total },
      );
    }
    if (input.max_eta_minutes !== undefined && v.eta > input.max_eta_minutes) {
      throw new AppError(
        'CONSTRAINT_MAX_ETA',
        `Delivery takes about ${v.eta} min, over your limit of ${input.max_eta_minutes}.`,
        422,
        {
          eta_minutes: v.eta,
          max_eta_minutes: input.max_eta_minutes,
        },
      );
    }
    const extra: string[] = [];
    if (v.total > deps.config.HIGH_VALUE_THRESHOLD_INR) extra.push('HIGH_VALUE');
    if (v.total > profile.defaultBudget) extra.push('OVER_BUDGET');

    // Only one live confirmation per cart.
    await tx.execute(
      sql`UPDATE order_confirmations SET expires_at = ${now.toISOString()} WHERE cart_id = ${cart.id} AND used_at IS NULL AND expires_at > ${now.toISOString()}`,
    );
    const token = 'cnf_' + randomBytes(32).toString('base64url');
    await tx.execute(sql`
      INSERT INTO order_confirmations (user_id, cart_id, cart_version, token_hash, total, items_snapshot, eta_minutes,
        requires_extra_confirmation, extra_reasons, created_at, expires_at)
      VALUES (${userId}, ${cart.id}, ${cart.version}, ${sha256(token)}, ${v.total}, ${JSON.stringify(v.lines)}::jsonb, ${v.eta},
        ${extra.length > 0}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(extra)}::jsonb)), ${now.toISOString()},
        ${new Date(now.getTime() + deps.config.CONFIRMATION_TTL_SECONDS * 1000).toISOString()})`);

    return {
      ok: true as const,
      confirmation_id: token,
      expires_in_seconds: deps.config.CONFIRMATION_TTL_SECONDS,
      restaurant: v.restaurant,
      items: v.lines.map((l) => ({
        dish_id: l.dish_id,
        name: l.name,
        quantity: l.quantity,
        unit_price: l.unit_price,
        line_total: l.line_total,
        acknowledged_warnings: l.acknowledged_warnings,
      })),
      total: v.total,
      eta_minutes: v.eta,
      deliver_to: deliverTo(profile),
      checks: {
        diet: 'pass',
        allergens: 'pass',
        restaurant_open: 'pass',
        warnings_acknowledged: v.lines.flatMap((l) => l.acknowledged_warnings),
        max_total: input.max_total !== undefined ? `pass (≤ ₹${input.max_total})` : 'not set',
        max_eta:
          input.max_eta_minutes !== undefined ? `pass (≤ ${input.max_eta_minutes} min)` : 'not set',
        budget:
          v.total > profile.defaultBudget
            ? `over (budget ₹${profile.defaultBudget})`
            : `pass (≤ ₹${profile.defaultBudget})`,
        high_value:
          v.total > deps.config.HIGH_VALUE_THRESHOLD_INR
            ? `over ₹${deps.config.HIGH_VALUE_THRESHOLD_INR}`
            : 'n/a',
      },
      requires_extra_confirmation: extra.length > 0,
      extra_reasons: extra,
      instruction: extra.length
        ? `Show this preview and say clearly that the total is ₹${v.total} (${extra.join(', ')}). Only after the user explicitly confirms this amount, call place_order with acknowledged_total=${v.total}.`
        : 'Show this preview to the user and wait for an explicit yes before calling place_order.',
    };
  });
  await writeAudit(deps.db, {
    userId,
    source: channel === 'web' ? 'rest' : channel,
    action: 'preview_order',
    outcome: res.ok ? 'ok' : 'warned',
    details: res.ok ? { total: res.total } : { dish_id: res.dish_id },
  }).catch(() => undefined);
  return res;
}

export type PlaceInput = { confirmation_id: string; acknowledged_total?: number };

type ConfirmationRow = {
  id: string;
  user_id: string;
  cart_id: string;
  cart_version: number;
  total: number;
  eta_minutes: number;
  requires_extra_confirmation: boolean;
  extra_reasons: string[];
  created_at: Date;
  expires_at: Date;
  used_at: Date | null;
};

export async function placeOrder(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  input: PlaceInput,
) {
  const now = deps.now();
  const invalid = () =>
    new AppError(
      'CONFIRMATION_INVALID',
      'That confirmation id is not valid. Call preview_order to get one.',
      404,
    );
  if (!/^cnf_[A-Za-z0-9_-]{43}$/.test(input.confirmation_id)) throw invalid();
  try {
    const res = await deps.db.transaction(async (tx) => {
      const c = (
        await tx.execute<ConfirmationRow>(
          sql`SELECT * FROM order_confirmations WHERE token_hash = ${sha256(input.confirmation_id)} FOR UPDATE`,
        )
      ).rows[0];
      if (!c || c.user_id !== userId) throw invalid(); // same answer for both: no probing other users' ids
      if (c.used_at) {
        const [o] = (
          await tx.execute<{ id: string }>(
            sql`SELECT id FROM orders WHERE confirmation_id = ${c.id}`,
          )
        ).rows;
        return { orderId: o!.id, alreadyPlaced: true };
      }
      if (new Date(c.expires_at) <= now) {
        throw new AppError(
          'CONFIRMATION_EXPIRED',
          'That confirmation expired. Call preview_order again.',
          410,
        );
      }
      const cart = (
        await tx.execute<{
          id: string;
          status: string;
          version: number;
          restaurant_id: string | null;
        }>(
          sql`SELECT id, status, version, restaurant_id FROM carts WHERE id = ${c.cart_id} AND user_id = ${userId} FOR UPDATE`,
        )
      ).rows[0];
      if (!cart || cart.status !== 'active' || cart.version !== c.cart_version) {
        throw new AppError(
          'CONFIRMATION_STALE',
          'The cart changed after the preview. Call preview_order again.',
          409,
        );
      }
      if (c.requires_extra_confirmation && input.acknowledged_total === undefined) {
        throw new AppError(
          'EXTRA_CONFIRMATION_REQUIRED',
          `This order is ₹${c.total} (${c.extra_reasons.join(', ')}). Ask the user to confirm the amount, then pass acknowledged_total=${c.total}.`,
          409,
          { total: c.total, reasons: c.extra_reasons },
        );
      }
      if (input.acknowledged_total !== undefined && input.acknowledged_total !== c.total) {
        throw new AppError(
          'ACKNOWLEDGED_TOTAL_MISMATCH',
          `The confirmed amount doesn't match the total ₹${c.total}.`,
          409,
          { total: c.total },
        );
      }

      const profile = await loadProfile(tx, userId);
      const v = await validateCart(deps, tx, profile, cart);
      if ('status' in v) {
        throw new AppError(
          'NEEDS_ACKNOWLEDGEMENT',
          'An item needs a warning acknowledged first. Preview again.',
          409,
          { dish_id: v.dish_id, warnings: v.warnings },
        );
      }
      if (v.total !== c.total) {
        throw new AppError(
          'PRICE_CHANGED',
          `Prices changed (now ₹${v.total}). Preview again.`,
          409,
          { previous_total: c.total, total: v.total },
        );
      }

      const schedule = buildSchedule(
        now,
        Math.max(...v.lines.map((l) => l.prep_minutes)),
        v.travel,
        deps.config,
      );
      const trace = {
        decision: 'approved',
        checks: {
          diet: 'pass',
          allergens: 'pass',
          warnings_acknowledged: v.lines.flatMap((l) => l.acknowledged_warnings),
          restaurant_open: 'pass',
          budget: c.extra_reasons.includes('OVER_BUDGET') ? 'over, confirmed' : 'pass',
          high_value: c.extra_reasons.includes('HIGH_VALUE') ? 'over, confirmed' : 'n/a',
        },
        confirmation: {
          previewed_at: new Date(c.created_at).toISOString(),
          placed_at: now.toISOString(),
          extra_confirmation: c.requires_extra_confirmation,
        },
        channel,
      };
      // The address comes from the profile: no tool or body can set it.
      const delivery = {
        city: profile.city,
        address_line: profile.addressLine,
        lat: profile.lat,
        lng: profile.lng,
      };
      const [order] = (
        await tx.execute<{ id: string }>(sql`
          INSERT INTO orders (user_id, restaurant_id, confirmation_id, status, total, eta_minutes, delivery_snapshot,
            decision_trace, placed_at, schedule, next_transition_at)
          VALUES (${userId}, ${v.restaurant.id}, ${c.id}, 'PLACED', ${v.total}, ${v.eta}, ${JSON.stringify(delivery)}::jsonb,
            ${JSON.stringify(trace)}::jsonb, ${now.toISOString()}, ${JSON.stringify(schedule)}::jsonb, ${schedule.accepted_at})
          RETURNING id`)
      ).rows;
      for (const l of v.lines) {
        await tx.execute(sql`
          INSERT INTO order_items (order_id, dish_id, family_id, name_snapshot, unit_price, quantity, spice_level,
            acknowledged_warnings, added_by_user_id)
          VALUES (${order!.id}, ${l.dish_id}, ${l.family_id}, ${l.name}, ${l.unit_price}, ${l.quantity}, ${l.spice},
            ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(l.acknowledged_warnings)}::jsonb)), ${userId})`);
      }
      await tx.execute(sql`
        INSERT INTO order_status_events (order_id, from_status, to_status, actor, created_at)
        VALUES (${order!.id}, NULL, 'PLACED', 'user', ${now.toISOString()})`);
      await tx.execute(
        sql`UPDATE order_confirmations SET used_at = ${now.toISOString()} WHERE id = ${c.id}`,
      );
      await tx.execute(
        sql`UPDATE carts SET status = 'checked_out', updated_at = ${now.toISOString()} WHERE id = ${cart.id}`,
      );
      return { orderId: order!.id, alreadyPlaced: false };
    });
    await writeAudit(deps.db, {
      userId,
      source: channel === 'web' ? 'rest' : channel,
      action: 'place_order',
      outcome: 'ok',
      details: { order_id: res.orderId, already_placed: res.alreadyPlaced },
    }).catch(() => undefined);
    return res;
  } catch (e) {
    if (e instanceof AppError) {
      await writeAudit(deps.db, {
        userId,
        source: channel === 'web' ? 'rest' : channel,
        action: 'place_order',
        outcome: 'blocked',
        code: e.code,
      }).catch(() => undefined);
    }
    throw e;
  }
}
