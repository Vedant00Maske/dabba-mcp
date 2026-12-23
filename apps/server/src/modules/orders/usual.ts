// Preference memory, "your usual" (PLAN.md 9.12, G2): worked out on demand from the user's own orders.
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';

export type UsualOrder = {
  order_id: string; // the most recent order with this exact set, for `reorder`
  restaurant_id: string;
  restaurant: string;
  items: Array<{ dish_id: string; name: string; quantity: number }>;
  times: number; // 1 = no repeat yet, so this is just the most recent order
};

export type UsualRow = {
  order_id: string;
  restaurant_id: string;
  restaurant: string;
  placed_at: Date;
  dish_id: string;
  name: string;
  quantity: number;
};

/** The most frequent identical (restaurant, dishes and quantities) set ordered at least twice, the
 *  most recent one on a tie; else the most recent order. Rows must be newest first. */
export function pickUsual(rows: UsualRow[]): UsualOrder | null {
  const orders = new Map<string, UsualOrder>();
  for (const r of rows) {
    const o = orders.get(r.order_id) ?? {
      order_id: r.order_id,
      restaurant_id: r.restaurant_id,
      restaurant: r.restaurant,
      items: [],
      times: 1,
    };
    o.items.push({ dish_id: r.dish_id, name: r.name, quantity: r.quantity });
    orders.set(r.order_id, o);
  }
  const bySet = new Map<string, UsualOrder>(); // Map keeps first-seen (newest) order per set
  for (const o of orders.values()) {
    const key = `${o.restaurant_id}|${o.items
      .map((i) => `${i.dish_id}×${i.quantity}`)
      .sort()
      .join(',')}`;
    const seen = bySet.get(key);
    if (seen) seen.times++;
    else bySet.set(key, { ...o });
  }
  let best: UsualOrder | null = null;
  for (const o of bySet.values()) if (o.times >= 2 && (!best || o.times > best.times)) best = o;
  return best ?? orders.values().next().value ?? null;
}

export async function usualOrder(db: Db, userId: string, now: Date): Promise<UsualOrder | null> {
  const since = new Date(now.getTime() - 90 * 86_400_000).toISOString();
  const { rows } = await db.execute<UsualRow>(sql`
    SELECT o.id AS order_id, o.restaurant_id, r.name AS restaurant, o.placed_at,
           oi.dish_id, oi.name_snapshot AS name, oi.quantity
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    JOIN restaurants r ON r.id = o.restaurant_id
    WHERE o.user_id = ${userId} AND o.status <> 'CANCELLED' AND o.placed_at > ${since}
    ORDER BY o.placed_at DESC, o.id, oi.dish_id
    LIMIT 1000`);
  return pickUsual(rows);
}
