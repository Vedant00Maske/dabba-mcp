// Postgres-backed fixed-window counters (PLAN.md 14.4): instances share no memory.
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';
import { AppError } from '../../lib/errors.js';

export type Limit = { key: string; windowSeconds: number; max: number };

export async function hitLimit(
  db: Db,
  l: Limit,
  now: Date,
): Promise<{ count: number; retryAfter: number }> {
  const windowMs = l.windowSeconds * 1000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const res = await db.execute<{ count: number }>(sql`
    INSERT INTO rate_limits (key, window_start, count) VALUES (${l.key}, ${start.toISOString()}, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
    RETURNING count`);
  const retryAfter = Math.ceil((start.getTime() + windowMs - now.getTime()) / 1000);
  return { count: Number(res.rows[0]!.count), retryAfter };
}

/** Counts this request; throws 429 RATE_LIMITED once over the limit. */
export async function enforceLimits(
  db: Db,
  limits: Limit[],
  now: Date,
  enabled = true,
): Promise<void> {
  if (!enabled) return;
  for (const l of limits) {
    const { count, retryAfter } = await hitLimit(db, l, now);
    if (count > l.max) {
      throw new AppError(
        'RATE_LIMITED',
        'Too many requests. Try again later.',
        429,
        { retry_after_seconds: retryAfter },
        true,
      );
    }
  }
}

/** Reads a counter without incrementing it (for login backoff checks). */
export async function peekLimit(db: Db, l: Limit, now: Date): Promise<number> {
  const windowMs = l.windowSeconds * 1000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const res = await db.execute<{ count: number }>(
    sql`SELECT count FROM rate_limits WHERE key = ${l.key} AND window_start = ${start.toISOString()}`,
  );
  return Number(res.rows[0]?.count ?? 0);
}
