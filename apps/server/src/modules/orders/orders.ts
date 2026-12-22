// Track, list, cancel, reorder (PLAN.md 9.9, 9.6.2). Every read advances the order first.
import { sql } from 'drizzle-orm';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../lib/errors.js';
import { writeAudit } from '../audit/audit.js';
import { addToCart, clearCart, viewCart, type Channel } from '../cart/cart.js';
import { advanceDue, applyDue, lockOrder } from './advance.js';
import { CANCELLABLE, type OrderStatus, type Schedule } from './schedule.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new AppError('ORDER_NOT_FOUND', 'No such order on your account.', 404);

type OrderRow = {
  id: string;
  restaurant_id: string;
  status: OrderStatus;
  total: number;
  eta_minutes: number;
  placed_at: Date;
  schedule: Schedule;
  delivery_snapshot: { city: string; address_line: string | null };
  cancelled_at: Date | null;
  cancel_reason: string | null;
};

async function orderView(deps: AppDeps, o: OrderRow) {
  const [items, events] = await Promise.all([
    deps.db.execute<{
      dish_id: string;
      name_snapshot: string;
      unit_price: number;
      quantity: number;
      acknowledged_warnings: string[];
    }>(
      sql`SELECT dish_id, name_snapshot, unit_price, quantity, acknowledged_warnings FROM order_items WHERE order_id = ${o.id} ORDER BY name_snapshot, dish_id`,
    ),
    deps.db.execute<{
      from_status: OrderStatus | null;
      to_status: OrderStatus;
      actor: string;
      created_at: Date;
    }>(
      sql`SELECT from_status, to_status, actor, created_at FROM order_status_events WHERE order_id = ${o.id} ORDER BY id`,
    ),
  ]);
  const r = deps.catalogue.restaurants.get(o.restaurant_id)!;
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { id: r.id, name: r.name },
    items: items.rows.map((i) => ({
      dish_id: i.dish_id,
      name: i.name_snapshot,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.unit_price * i.quantity,
      acknowledged_warnings: i.acknowledged_warnings,
    })),
    total: o.total,
    placed_at: new Date(o.placed_at).toISOString(),
    eta_minutes: o.eta_minutes,
    eta_at: o.status === 'CANCELLED' ? null : o.schedule.delivered_at,
    deliver_to: o.delivery_snapshot.address_line ?? `${o.delivery_snapshot.city} (city centre)`,
    cancellable: CANCELLABLE.includes(o.status),
    timeline: events.rows.map((e) => ({
      status: e.to_status,
      at: new Date(e.created_at).toISOString(),
      by: e.actor,
    })),
    ...(o.status === 'CANCELLED'
      ? { cancelled_at: new Date(o.cancelled_at!).toISOString(), cancel_reason: o.cancel_reason }
      : {}),
  };
}

async function readOrder(deps: AppDeps, userId: string, orderId: string): Promise<OrderRow | null> {
  const rows = await deps.db.execute<OrderRow>(sql`
    SELECT id, restaurant_id, status, total, eta_minutes, placed_at, schedule, delivery_snapshot, cancelled_at, cancel_reason
    FROM orders WHERE id = ${orderId} AND user_id = ${userId}`);
  return rows.rows[0] ?? null;
}

/** Advance (ownership-checked), then view. Default = the user's latest order. */
export async function trackOrder(deps: AppDeps, userId: string, orderId?: string) {
  let id = orderId;
  if (id === undefined) {
    const [latest] = (
      await deps.db.execute<{ id: string }>(
        sql`SELECT id FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC LIMIT 1`,
      )
    ).rows;
    if (!latest) throw new AppError('ORDER_NOT_FOUND', "You haven't placed any orders yet.", 404);
    id = latest.id;
  }
  if (!UUID.test(id)) throw notFound();
  await deps.db.transaction(async (tx) => {
    const o = await lockOrder(tx, id!, userId);
    if (o) await applyDue(tx, o, deps.now());
  });
  const o = await readOrder(deps, userId, id);
  if (!o) throw notFound();
  return { ok: true as const, order: await orderView(deps, o) };
}

export async function listOrders(deps: AppDeps, userId: string, limit = 20) {
  await advanceDue(deps.db, deps.now(), 50, userId);
  const rows = await deps.db.execute<OrderRow>(sql`
    SELECT id, restaurant_id, status, total, eta_minutes, placed_at, schedule, delivery_snapshot, cancelled_at, cancel_reason
    FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC LIMIT ${limit}`);
  return {
    ok: true as const,
    orders: rows.rows.map((o) => {
      const r = deps.catalogue.restaurants.get(o.restaurant_id)!;
      return {
        order_id: o.id,
        status: o.status,
        restaurant: { id: r.id, name: r.name },
        total: o.total,
        placed_at: new Date(o.placed_at).toISOString(),
        cancellable: CANCELLABLE.includes(o.status),
      };
    }),
  };
}

export async function cancelOrder(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  orderId: string,
  reason?: string,
) {
  if (!UUID.test(orderId)) throw notFound();
  const now = deps.now();
  const result = await deps.db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId, userId);
    if (!o) throw notFound();
    // Advance to "now" first: whether it can be cancelled depends only on the real time.
    const { status } = await applyDue(tx, o, now);
    if (!CANCELLABLE.includes(status)) {
      throw new AppError(
        'CANNOT_CANCEL',
        `This order is ${status.replace(/_/g, ' ').toLowerCase()} and can't be cancelled.`,
        409,
        { status },
      );
    }
    await tx.execute(sql`
      UPDATE orders SET status = 'CANCELLED', cancelled_at = ${now.toISOString()}, next_transition_at = NULL,
        cancel_reason = ${reason?.slice(0, 200) ?? null}
      WHERE id = ${orderId}`);
    await tx.execute(sql`
      INSERT INTO order_status_events (order_id, from_status, to_status, actor, created_at)
      VALUES (${orderId}, ${status}, 'CANCELLED', 'user', ${now.toISOString()})`);
    return status;
  });
  await writeAudit(deps.db, {
    userId,
    source: channel === 'web' ? 'rest' : channel,
    action: 'cancel_order',
    outcome: 'ok',
    details: { order_id: orderId, from: result },
  }).catch(() => undefined);
  return trackOrder(deps, userId, orderId);
}

/**
 * Reorder into the cart (9.6.2): every item is re-validated with the current profile and catalogue.
 * Items that are now blocked or need a warning acknowledged are skipped with the reason.
 */
export async function reorder(
  deps: AppDeps,
  userId: string,
  channel: Channel,
  input: { order_id?: string; replace_cart?: boolean },
) {
  let id = input.order_id;
  if (id === undefined) {
    await advanceDue(deps.db, deps.now(), 50, userId); // "delivered" by schedule counts, swept or not
    const [latest] = (
      await deps.db.execute<{ id: string }>(
        sql`SELECT id FROM orders WHERE user_id = ${userId} AND status = 'DELIVERED' ORDER BY placed_at DESC LIMIT 1`,
      )
    ).rows;
    if (!latest) throw new AppError('ORDER_NOT_FOUND', 'No delivered orders to repeat yet.', 404);
    id = latest.id;
  }
  if (!UUID.test(id) || !(await readOrder(deps, userId, id))) throw notFound();
  const current = await viewCart(deps, userId);
  if (current.cart.items.length) {
    if (!input.replace_cart)
      throw new AppError(
        'CART_NOT_EMPTY',
        'Your cart already has items. Pass replace_cart: true to replace them.',
        409,
      );
    await clearCart(deps, userId, channel);
  }
  const items = (
    await deps.db.execute<{ dish_id: string; name_snapshot: string; quantity: number }>(
      sql`SELECT dish_id, name_snapshot, quantity FROM order_items WHERE order_id = ${id} ORDER BY name_snapshot, dish_id`,
    )
  ).rows;
  const added: Array<{ dish_id: string; name: string; quantity: number }> = [];
  const skipped: Array<{ dish_id: string; name: string; code: string; reason: string }> = [];
  for (const it of items) {
    try {
      const res = await addToCart(deps, userId, channel, {
        dish_id: it.dish_id,
        quantity: it.quantity,
      });
      if (res.ok)
        added.push({ dish_id: it.dish_id, name: it.name_snapshot, quantity: it.quantity });
      else
        skipped.push({
          dish_id: it.dish_id,
          name: it.name_snapshot,
          code: 'NEEDS_ACKNOWLEDGEMENT',
          reason: res.warnings.map((w) => w.reason).join('; '),
        });
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      skipped.push({
        dish_id: it.dish_id,
        name: it.name_snapshot,
        code: e.code,
        reason: e.message,
      });
    }
  }
  return {
    ok: true as const,
    from_order_id: id,
    added,
    skipped,
    cart: (await viewCart(deps, userId)).cart,
  };
}
