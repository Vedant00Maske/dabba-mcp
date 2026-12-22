// Cart (PLAN.md 9.6). Every change: lock the cart row, re-validate against Postgres, version + 1,
// return the full cart. One restaurant per cart. Warnings need an explicit acknowledgement (D9/D10).
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import {
  cartItems,
  carts,
  dishes as dishesTable,
  pendingWarningAcks,
  restaurants as restaurantsTable,
  type Db,
} from '@twiggy/db';
import type { AppDeps } from '../../deps.js';
import { searchDeps } from '../../deps.js';
import { AppError, ID_HINT } from '../../lib/errors.js';
import { writeAudit } from '../audit/audit.js';
import { cartEta } from '../eta/eta.js';
import { loadProfile } from '../profile/service.js';
import type { UserProfile } from '../profile/types.js';
import { evaluateDish, type Verdict } from '../safety/evaluate.js';
import { locate, search, SearchInputSchema } from '../search/search.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type Channel = 'web' | 'mcp' | 'genie';
export const MAX_DISTINCT_ITEMS = 15;
export const MAX_QTY = 20;

const BLOCK_STATUS: Record<string, number> = { RESTAURANT_CLOSED: 409, DISH_UNAVAILABLE: 409 };

export type NeedsAck = {
  ok: false;
  status: 'needs_acknowledgement';
  dish_id: string;
  warnings: Array<{ code: string; reason: string }>;
  ack_id?: string;
  instruction: string;
};

// ---------- reading ----------

async function lockActiveCart(tx: Tx, userId: string, create: boolean) {
  if (create) {
    await tx.execute(
      sql`INSERT INTO carts (user_id) VALUES (${userId}) ON CONFLICT (user_id) WHERE status = 'active' DO NOTHING`,
    );
  }
  const rows = await tx.execute<{ id: string; restaurant_id: string | null; version: number }>(
    sql`SELECT id, restaurant_id, version FROM carts WHERE user_id = ${userId} AND status = 'active' FOR UPDATE`,
  );
  return rows.rows[0] ?? null;
}

export async function cartView(deps: AppDeps, db: Db | Tx, profile: UserProfile) {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, profile.userId), eq(carts.status, 'active')));
  const empty = {
    id: cart?.id ?? null,
    version: cart?.version ?? 0,
    restaurant: null,
    items: [],
    item_count: 0,
    total: 0,
    eta_minutes: null,
  };
  if (!cart?.restaurantId) return empty;
  const items = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.createdAt, cartItems.dishId);
  if (!items.length) return empty;
  const cat = deps.catalogue;
  const r = cat.restaurants.get(cart.restaurantId)!;
  const [live] = await db
    .select({ isOpen: restaurantsTable.isOpen })
    .from(restaurantsTable)
    .where(eq(restaurantsTable.id, r.id));
  const priced = await db
    .select({ id: dishesTable.id, price: dishesTable.price, prep: dishesTable.prepMinutes })
    .from(dishesTable)
    .where(
      inArray(
        dishesTable.id,
        items.map((i) => i.dishId),
      ),
    );
  const price = new Map(priced.map((p) => [p.id, p]));
  const lines = items.map((i) => {
    const d = cat.dishes.get(i.dishId)!;
    const unit = price.get(i.dishId)!.price; // prices only ever from Postgres
    const sizes = (cat.siblings.get(`${r.id}:${d.familyId}`) ?? [])
      .filter((id) => id !== d.id)
      .map((id) => cat.dishes.get(id)!)
      .map((s) => ({ size: s.size, dish_id: s.id, price: s.price }));
    return {
      dish_id: i.dishId,
      name: d.name,
      size: d.size,
      quantity: i.quantity,
      unit_price: unit,
      line_total: unit * i.quantity,
      spice: d.spiceLevel,
      acknowledged_warnings: i.acknowledgedWarnings,
      other_sizes: sizes,
    };
  });
  const travel = locate(searchDeps(deps), profile, r).travelMinutes;
  return {
    id: cart.id,
    version: cart.version,
    restaurant: { id: r.id, name: r.name, is_open: live?.isOpen ?? false },
    items: lines,
    item_count: lines.reduce((s, l) => s + l.quantity, 0),
    total: lines.reduce((s, l) => s + l.line_total, 0),
    eta_minutes: cartEta(
      items.map((i) => price.get(i.dishId)!.prep),
      travel,
    ),
  };
}

export async function viewCart(deps: AppDeps, userId: string) {
  const profile = await loadProfile(deps.db, userId);
  return { ok: true as const, cart: await cartView(deps, deps.db, profile) };
}

// ---------- validation ----------

/** Live verdict: open/available flags and the profile are re-read from Postgres. */
async function liveVerdict(
  deps: AppDeps,
  tx: Tx,
  profile: UserProfile,
  dishId: string,
): Promise<{ verdict: Verdict; price: number }> {
  const cat = deps.catalogue;
  const d = cat.dishes.get(dishId);
  if (!d)
    throw new AppError('DISH_NOT_FOUND', `No dish with id ${dishId}.`, 404, {
      dish_id: dishId,
      hint: ID_HINT,
    });
  const r = cat.restaurants.get(d.restaurantId)!;
  const loc = locate(searchDeps(deps), profile, r);
  if (r.city !== profile.city || loc.distanceKm > deps.config.MAX_DELIVERY_KM) {
    throw new AppError(
      'OUT_OF_DELIVERY_AREA',
      `${r.name} doesn't deliver to you (${profile.city}).`,
      400,
      { dish_id: dishId, restaurant_id: r.id },
    );
  }
  const [row] = await tx
    .select({
      price: dishesTable.price,
      isAvailable: dishesTable.isAvailable,
      isOpen: restaurantsTable.isOpen,
    })
    .from(dishesTable)
    .innerJoin(restaurantsTable, eq(restaurantsTable.id, dishesTable.restaurantId))
    .where(eq(dishesTable.id, dishId));
  const verdict = evaluateDish(
    profile,
    { ...d, isAvailable: row!.isAvailable },
    cat.families.get(d.familyId)!,
    { isOpen: row!.isOpen, opensAt: r.opensAt, closesAt: r.closesAt },
    { enforceOpenHours: deps.config.ENFORCE_OPEN_HOURS, now: deps.now() },
  );
  return { verdict, price: row!.price };
}

function safeAlternatives(deps: AppDeps, profile: UserProfile, dishId: string) {
  const d = deps.catalogue.dishes.get(dishId)!;
  try {
    const res = search(
      searchDeps(deps),
      profile,
      SearchInputSchema.parse({
        restaurant_id: d.restaurantId,
        limit: 1,
        dishes_per_restaurant: 3,
      }),
    );
    return (res.results[0]?.dishes ?? [])
      .filter((x) => !('safety' in x))
      .map((x) => ({ dish_id: x.id, name: x.name, price: x.price }));
  } catch {
    return [];
  }
}

function blockError(deps: AppDeps, profile: UserProfile, dishId: string, v: Verdict): AppError {
  const fail = v.checks.at(-1)!;
  const name = deps.catalogue.dishes.get(dishId)!.name;
  return new AppError(fail.code!, `${name}: ${fail.reason}.`, BLOCK_STATUS[fail.code!] ?? 422, {
    dish_id: dishId,
    reason: fail.reason,
    source: fail.source,
    can_override: false,
    safe_alternatives: safeAlternatives(deps, profile, dishId),
  });
}

function warningsOf(v: Verdict) {
  return v.checks
    .filter((c) => c.result === 'warn')
    .map((c) => ({ code: c.code!, reason: c.reason }));
}

// ---------- changes ----------

type AddInput = { dish_id: string; quantity?: number; acknowledge_warnings?: string[] };

async function bump(tx: Tx, cartId: string, restaurantId: string | null, now: Date) {
  await tx
    .update(carts)
    .set({ version: sql`${carts.version} + 1`, restaurantId, updatedAt: now })
    .where(eq(carts.id, cartId));
}

async function checkLimits(tx: Tx, cartId: string, maxInr: number) {
  const rows = await tx.execute<{ n: number; total: number; max_q: number }>(sql`
    SELECT count(*)::int AS n, coalesce(sum(ci.quantity * d.price), 0)::int AS total, coalesce(max(ci.quantity), 0)::int AS max_q
    FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.cart_id = ${cartId}`);
  const { n, total, max_q } = rows.rows[0]!;
  if (max_q > MAX_QTY) throw new AppError('QUANTITY_LIMIT', `At most ${MAX_QTY} of one dish.`, 400);
  if (n > MAX_DISTINCT_ITEMS)
    throw new AppError(
      'CART_LIMIT',
      `At most ${MAX_DISTINCT_ITEMS} different dishes per cart.`,
      400,
    );
  if (total > maxInr)
    throw new AppError('CART_LIMIT', `Cart total can't exceed ₹${maxInr}.`, 400, { total });
}

/**
 * Validates + inserts one dish into the locked cart. Returns NeedsAck instead of adding when the
 * verdict is WARN and the warnings weren't acknowledged through the channel's allowed path.
 */
async function addInTx(
  deps: AppDeps,
  tx: Tx,
  profile: UserProfile,
  channel: Channel,
  cart: { id: string; restaurant_id: string | null },
  input: AddInput,
  opts: { preAcknowledged?: string[]; replaceDishId?: string } = {},
): Promise<NeedsAck | null> {
  const qty = input.quantity ?? 1;
  const { verdict } = await liveVerdict(deps, tx, profile, input.dish_id);
  if (verdict.status === 'BLOCK') throw blockError(deps, profile, input.dish_id, verdict);

  let acknowledged: string[] = [];
  if (verdict.status === 'WARN') {
    const given = opts.preAcknowledged ?? input.acknowledge_warnings;
    if (input.acknowledge_warnings && channel !== 'mcp') {
      throw new AppError(
        'ACK_VIA_UI_ONLY',
        'Warnings can only be acknowledged by the user in the popup.',
        403,
      );
    }
    const covers = given && verdict.warningCodes.every((c) => given.includes(c));
    if (given && !covers && channel === 'mcp') {
      throw new AppError(
        'ACK_INVALID',
        'acknowledge_warnings must list exactly the current warning codes.',
        400,
        { expected: verdict.warningCodes },
      );
    }
    if (!covers) {
      const warnings = warningsOf(verdict);
      if (channel === 'mcp') {
        return {
          ok: false,
          status: 'needs_acknowledgement',
          dish_id: input.dish_id,
          warnings,
          instruction:
            'Tell the user this warning clearly. Only if they explicitly agree, call add_to_cart again with acknowledge_warnings set to these codes.',
        };
      }
      const [ack] = await tx
        .insert(pendingWarningAcks)
        .values({
          userId: profile.userId,
          dishId: input.dish_id,
          quantity: qty,
          replaceDishId: opts.replaceDishId ?? null,
          warningCodes: verdict.warningCodes,
          expiresAt: new Date(deps.now().getTime() + deps.config.WARNING_ACK_TTL_SECONDS * 1000),
        })
        .returning({ id: pendingWarningAcks.id });
      return {
        ok: false,
        status: 'needs_acknowledgement',
        dish_id: input.dish_id,
        warnings,
        ack_id: ack!.id,
        instruction: 'The user must confirm this warning in the popup before the dish is added.',
      };
    }
    acknowledged = verdict.warningCodes;
  }

  const dish = deps.catalogue.dishes.get(input.dish_id)!;
  if (cart.restaurant_id && cart.restaurant_id !== dish.restaurantId) {
    const current = deps.catalogue.restaurants.get(cart.restaurant_id)!;
    throw new AppError(
      'CART_DIFFERENT_RESTAURANT',
      `Your cart has items from ${current.name}. One restaurant per cart: clear it first?`,
      409,
      {
        cart_restaurant: { id: current.id, name: current.name },
      },
    );
  }
  const [existing] = await tx
    .select({ quantity: cartItems.quantity })
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dish_id)));
  if ((existing?.quantity ?? 0) + qty > MAX_QTY) {
    throw new AppError(
      'QUANTITY_LIMIT',
      `At most ${MAX_QTY} of one dish (you have ${existing?.quantity ?? 0}).`,
      400,
      { dish_id: input.dish_id },
    );
  }
  await tx.execute(sql`
    INSERT INTO cart_items (cart_id, dish_id, quantity, added_by_user_id, acknowledged_warnings)
    VALUES (${cart.id}, ${input.dish_id}, ${qty}, ${profile.userId},
            ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(acknowledged)}::jsonb)))
    ON CONFLICT (cart_id, dish_id) DO UPDATE SET
      quantity = cart_items.quantity + EXCLUDED.quantity,
      acknowledged_warnings = (SELECT ARRAY(SELECT DISTINCT unnest(cart_items.acknowledged_warnings || EXCLUDED.acknowledged_warnings)))`);
  cart.restaurant_id = dish.restaurantId;
  return null;
}

async function audit(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  action: string,
  outcome: 'ok' | 'blocked' | 'warned' | 'error',
  details: Record<string, unknown>,
  code?: string,
) {
  await writeAudit(deps.db, {
    userId,
    source: channel === 'web' ? 'rest' : channel,
    action,
    outcome,
    code,
    details,
  }).catch(() => undefined);
}

export async function addToCart(deps: AppDeps, userId: string, channel: Channel, input: AddInput) {
  try {
    const res = await deps.db.transaction(async (tx) => {
      const profile = await loadProfile(tx, userId);
      const cart = (await lockActiveCart(tx, userId, true))!;
      const needs = await addInTx(deps, tx, profile, channel, cart, input);
      if (needs) return needs;
      await checkLimits(tx, cart.id, deps.config.ORDER_HARD_MAX_INR);
      await bump(tx, cart.id, cart.restaurant_id, deps.now());
      return {
        ok: true as const,
        added: { dish_id: input.dish_id, quantity: input.quantity ?? 1 },
        cart: await cartView(deps, tx, profile),
      };
    });
    await audit(deps, userId, channel, 'add_to_cart', res.ok ? 'ok' : 'warned', {
      dish_id: input.dish_id,
      warnings: res.ok ? [] : res.warnings.map((w) => w.code),
    });
    return res;
  } catch (e) {
    if (e instanceof AppError)
      await audit(
        deps,
        userId,
        channel,
        'add_to_cart',
        'blocked',
        { dish_id: input.dish_id },
        e.code,
      );
    throw e;
  }
}

type UpdateInput = {
  dish_id: string;
  quantity?: number;
  replace_with_dish_id?: string;
  acknowledge_warnings?: string[];
};

export async function updateCartItem(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  input: UpdateInput,
) {
  if (input.quantity === undefined && !input.replace_with_dish_id) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Give a quantity (0 removes) or replace_with_dish_id.',
      400,
    );
  }
  const res = await deps.db
    .transaction(async (tx) => {
      const profile = await loadProfile(tx, userId);
      const cart = await lockActiveCart(tx, userId, false);
      if (!cart || !cart.restaurant_id)
        throw new AppError('CART_EMPTY', 'Your cart is empty.', 409);
      const [item] = await tx
        .select()
        .from(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dish_id)));
      if (!item)
        throw new AppError('ITEM_NOT_IN_CART', `${input.dish_id} isn't in your cart.`, 404, {
          dish_id: input.dish_id,
        });

      if (input.replace_with_dish_id) {
        // Swap = remove + add in one transaction; the replacement passes the same safety verdict.
        await tx.delete(cartItems).where(eq(cartItems.id, item.id));
        const [left] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(cartItems)
          .where(eq(cartItems.cartId, cart.id));
        if (!left!.n) cart.restaurant_id = null;
        const needs = await addInTx(
          deps,
          tx,
          profile,
          channel,
          cart,
          {
            dish_id: input.replace_with_dish_id,
            quantity: input.quantity || item.quantity,
            acknowledge_warnings: input.acknowledge_warnings,
          },
          { replaceDishId: input.dish_id },
        );
        if (needs) {
          // Nothing changes until the warning is acknowledged: undo the removal.
          throw new NeedsAckSignal(needs);
        }
      } else if (input.quantity === 0) {
        await tx.delete(cartItems).where(eq(cartItems.id, item.id));
        const [left] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(cartItems)
          .where(eq(cartItems.cartId, cart.id));
        if (!left!.n) cart.restaurant_id = null;
      } else {
        await tx
          .update(cartItems)
          .set({ quantity: input.quantity! })
          .where(eq(cartItems.id, item.id));
      }
      await checkLimits(tx, cart.id, deps.config.ORDER_HARD_MAX_INR);
      await bump(tx, cart.id, cart.restaurant_id, deps.now());
      return { ok: true as const, cart: await cartView(deps, tx, profile) };
    })
    .catch(async (e) => {
      if (e instanceof NeedsAckSignal) return persistAck(deps, userId, channel, e.needs, input);
      throw e;
    });
  await audit(deps, userId, channel, 'update_cart_item', res.ok ? 'ok' : 'warned', {
    dish_id: input.dish_id,
    replace_with: input.replace_with_dish_id ?? null,
  });
  return res;
}

/** A swap that needs acknowledgement rolled back; for web/genie the pending ack is recreated outside it. */
class NeedsAckSignal extends Error {
  constructor(readonly needs: NeedsAck) {
    super('needs_acknowledgement');
  }
}

async function persistAck(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  needs: NeedsAck,
  input: UpdateInput,
): Promise<NeedsAck> {
  if (channel === 'mcp') return needs;
  const [ack] = await deps.db
    .insert(pendingWarningAcks)
    .values({
      userId,
      dishId: needs.dish_id,
      quantity: input.quantity || 1,
      replaceDishId: input.dish_id,
      warningCodes: needs.warnings.map((w) => w.code),
      expiresAt: new Date(deps.now().getTime() + deps.config.WARNING_ACK_TTL_SECONDS * 1000),
    })
    .returning({ id: pendingWarningAcks.id });
  return { ...needs, ack_id: ack!.id };
}

export async function clearCart(deps: AppDeps, userId: string, channel: Channel) {
  const res = await deps.db.transaction(async (tx) => {
    const profile = await loadProfile(tx, userId);
    const cart = await lockActiveCart(tx, userId, false);
    if (cart) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await bump(tx, cart.id, null, deps.now());
    }
    return { ok: true as const, cart: await cartView(deps, tx, profile) };
  });
  await audit(deps, userId, channel, 'clear_cart', 'ok', {});
  return res;
}

/** Web popup decision (PLAN.md 9.6.3). The only way a warning is acknowledged in Genie/web. */
export async function resolveWarningAck(
  deps: AppDeps,
  userId: string,
  ackId: string,
  decision: 'add' | 'decline',
) {
  const now = deps.now();
  const res = await deps.db.transaction(async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      SELECT id FROM pending_warning_acks WHERE id = ${ackId} AND user_id = ${userId} FOR UPDATE`);
    if (!rows.rows[0])
      throw new AppError('ACK_NOT_FOUND', 'That warning has expired or does not exist.', 404);
    const [ack] = await tx
      .select()
      .from(pendingWarningAcks)
      .where(
        and(
          eq(pendingWarningAcks.id, ackId),
          isNull(pendingWarningAcks.resolvedAt),
          gt(pendingWarningAcks.expiresAt, now),
        ),
      );
    if (!ack)
      throw new AppError(
        'ACK_EXPIRED',
        'That warning has expired or was already answered. Please add the dish again.',
        410,
      );
    if (decision === 'decline') {
      await tx
        .update(pendingWarningAcks)
        .set({ resolvedAt: now, resolution: 'declined' })
        .where(eq(pendingWarningAcks.id, ackId));
      return {
        ok: true as const,
        decision,
        dish_id: ack.dishId,
        cart: await cartView(deps, tx, await loadProfile(tx, userId)),
      };
    }
    const profile = await loadProfile(tx, userId);
    const cart = (await lockActiveCart(tx, userId, true))!;
    if (ack.replaceDishId) {
      await tx
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, ack.replaceDishId)));
      const [left] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id));
      if (!left!.n) cart.restaurant_id = null;
    }
    // Re-evaluated now: a dish that became BLOCK in the meantime is refused; new warnings need a new popup.
    const needs = await addInTx(
      deps,
      tx,
      profile,
      'web',
      cart,
      { dish_id: ack.dishId, quantity: ack.quantity },
      { preAcknowledged: ack.warningCodes },
    );
    if (needs)
      throw new AppError(
        'ACK_STALE',
        'The warnings for this dish changed. Please add it again.',
        409,
      );
    await checkLimits(tx, cart.id, deps.config.ORDER_HARD_MAX_INR);
    await bump(tx, cart.id, cart.restaurant_id, now);
    await tx
      .update(pendingWarningAcks)
      .set({ resolvedAt: now, resolution: 'added' })
      .where(eq(pendingWarningAcks.id, ackId));
    return {
      ok: true as const,
      decision,
      dish_id: ack.dishId,
      cart: await cartView(deps, tx, profile),
    };
  });
  await audit(deps, userId, 'web', 'acknowledge_warning', 'ok', {
    ack_id: ackId,
    decision,
    dish_id: res.dish_id,
  });
  return res;
}
