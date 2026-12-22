// audit_events writer. Details carry ids and reason codes only: never tokens or free text.
import { auditEvents, type Db } from '@twiggy/db';

export type AuditEvent = {
  userId?: string | null;
  source: 'mcp' | 'genie' | 'rest' | 'system';
  action: string;
  outcome: 'ok' | 'blocked' | 'warned' | 'error';
  code?: string;
  details?: Record<string, unknown>;
  latencyMs?: number;
};

export async function writeAudit(db: Db, e: AuditEvent): Promise<void> {
  await db.insert(auditEvents).values({
    userId: e.userId ?? null,
    source: e.source,
    action: e.action,
    outcome: e.outcome,
    code: e.code ?? null,
    details: e.details ?? {},
    latencyMs: e.latencyMs ?? null,
  });
}
