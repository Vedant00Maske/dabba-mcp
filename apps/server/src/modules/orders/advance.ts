// The simulator (PLAN.md 9.9): advances an order to wherever its fixed schedule says it is now.
// Event timestamps are the scheduled times, so they're right however late the advance runs.
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';
import { dueTransitions, nextTransitionAt, type OrderStatus, type Schedule } from './schedule.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type LockedOrder = { id: string; status: OrderStatus; schedule: Schedule };

export type Transition = { order_id: string; from: OrderStatus; to: OrderStatus; at: string };

/** Applies due transitions to an order row the caller has already locked FOR UPDATE. */
export async function applyDue(
  tx: Tx,
  o: LockedOrder,
  now: Date,
): Promise<{ status: OrderStatus; transitions: Transition[] }> {
  const due = dueTransitions(o.status, o.schedule, now);
  if (!due.length) return { status: o.status, transitions: [] };
  let from = o.status;
  const transitions: Transition[] = [];
  for (const d of due) {
    await tx.execute(sql`
      INSERT INTO order_status_events (order_id, from_status, to_status, actor, created_at)
      VALUES (${o.id}, ${from}, ${d.to}, 'system', ${d.at.toISOString()})`);
    transitions.push({ order_id: o.id, from, to: d.to, at: d.at.toISOString() });
    from = d.to;
  }
  const next = nextTransitionAt(from, o.schedule);
  await tx.execute(sql`
    UPDATE orders SET status = ${from}, next_transition_at = ${next?.toISOString() ?? null},
      delivered_at = ${from === 'DELIVERED' ? due.at(-1)!.at.toISOString() : null}
    WHERE id = ${o.id}`);
  return { status: from, transitions };
}

async function lockOrder(tx: Tx, orderId: string, userId?: string): Promise<LockedOrder | null> {
  const rows = await tx.execute<LockedOrder>(
    userId
      ? sql`SELECT id, status, schedule FROM orders WHERE id = ${orderId} AND user_id = ${userId} FOR UPDATE`
      : sql`SELECT id, status, schedule FROM orders WHERE id = ${orderId} FOR UPDATE`,
  );
  return rows.rows[0] ?? null;
}

export async function advanceOrder(db: Db, orderId: string, now: Date): Promise<Transition[]> {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    return o ? (await applyDue(tx, o, now)).transitions : [];
  });
}

export { lockOrder };

/** Sweep: advances up to `limit` due orders; SKIP LOCKED keeps concurrent sweeps from colliding. */
export async function advanceDue(
  db: Db,
  now: Date,
  limit = 50,
  userId?: string,
): Promise<Transition[]> {
  return db.transaction(async (tx) => {
    const rows = await tx.execute<LockedOrder>(
      userId
        ? sql`SELECT id, status, schedule FROM orders WHERE next_transition_at <= ${now.toISOString()} AND user_id = ${userId}
              ORDER BY next_transition_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`
        : sql`SELECT id, status, schedule FROM orders WHERE next_transition_at <= ${now.toISOString()}
              ORDER BY next_transition_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`,
    );
    const all: Transition[] = [];
    for (const o of rows.rows) all.push(...(await applyDue(tx, o, now)).transitions);
    return all;
  });
}
