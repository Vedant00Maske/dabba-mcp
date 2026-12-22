// Data retention (PLAN.md 7.9), run by the daily cron.
import { sql } from 'drizzle-orm';
import type { Db } from '@twiggy/db';

export async function runRetention(db: Db, now: Date) {
  const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const n = async (q: ReturnType<typeof sql>) => (await db.execute(q)).rowCount ?? 0;
  return {
    eval_users: await n(
      sql`DELETE FROM users WHERE kind = 'eval' AND expires_at < ${now.toISOString()}`,
    ),
    sessions: await n(
      sql`DELETE FROM auth_sessions WHERE (revoked_at IS NOT NULL AND revoked_at < ${iso(7)}) OR expires_at < ${iso(7)}`,
    ),
    tokens: await n(
      sql`DELETE FROM auth_tokens WHERE (revoked_at IS NOT NULL AND revoked_at < ${iso(7)}) OR expires_at < ${iso(7)}`,
    ),
    // Used confirmations are referenced by orders and stay with them.
    confirmations: await n(
      sql`DELETE FROM order_confirmations WHERE used_at IS NULL AND expires_at < ${iso(7)}`,
    ),
    warning_acks: await n(sql`DELETE FROM pending_warning_acks WHERE expires_at < ${iso(7)}`),
    rate_limits: await n(sql`DELETE FROM rate_limits WHERE window_start < ${iso(2)}`),
    audit_events: await n(sql`DELETE FROM audit_events WHERE created_at < ${iso(30)}`),
  };
}
