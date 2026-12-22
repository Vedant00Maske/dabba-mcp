// Personal MCP tokens and eval tokens: opaque, stored as sha256, revocable (PLAN.md 9.1.1).
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { authTokens, users } from '@twiggy/db';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../lib/errors.js';
import { newOpaqueToken, sha256 } from './crypto.js';

const HOUR = 3_600_000;
const BEARER_CACHE_MS = 30_000;
const bearerCache = new Map<string, { at: number; value: BearerContext | null }>();
export type BearerContext = { userId: string; tokenId: string; kind: 'mcp' | 'eval' };

export async function createPersonalToken(deps: AppDeps, userId: string, label: string | null) {
  const raw = newOpaqueToken('tw_mcp_');
  const expiresAt = new Date(deps.now().getTime() + deps.config.MCP_TOKEN_TTL_DAYS * 24 * HOUR);
  const [row] = await deps.db
    .insert(authTokens)
    .values({
      userId,
      kind: 'mcp',
      tokenHash: sha256(raw),
      label: label?.slice(0, 60) ?? null,
      expiresAt,
    })
    .returning({ id: authTokens.id });
  return { id: row!.id, token: raw, label, expires_at: expiresAt.toISOString() };
}

export async function createEvalToken(
  deps: AppDeps,
  userId: string,
  tx: Parameters<Parameters<AppDeps['db']['transaction']>[0]>[0],
) {
  const raw = newOpaqueToken('tw_eval_');
  const expiresAt = new Date(deps.now().getTime() + deps.config.EVAL_TOKEN_TTL_HOURS * HOUR);
  await tx
    .insert(authTokens)
    .values({ userId, kind: 'eval', tokenHash: sha256(raw), label: 'eval', expiresAt });
  return raw;
}

export async function listPersonalTokens(deps: AppDeps, userId: string) {
  const rows = await deps.db
    .select()
    .from(authTokens)
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.kind, 'mcp'),
        isNull(authTokens.revokedAt),
        gt(authTokens.expiresAt, deps.now()),
      ),
    )
    .orderBy(desc(authTokens.createdAt));
  return rows.map((t) => ({
    id: t.id,
    label: t.label,
    created_at: t.createdAt.toISOString(),
    expires_at: t.expiresAt.toISOString(),
    last_used_at: t.lastUsedAt?.toISOString() ?? null,
  }));
}

export async function revokePersonalToken(deps: AppDeps, userId: string, tokenId: string) {
  const res = await deps.db
    .update(authTokens)
    .set({ revokedAt: deps.now() })
    .where(
      and(
        eq(authTokens.id, tokenId),
        eq(authTokens.userId, userId),
        eq(authTokens.kind, 'mcp'),
        isNull(authTokens.revokedAt),
      ),
    )
    .returning({ id: authTokens.id });
  if (!res.length) throw new AppError('NOT_FOUND', 'Token not found.', 404);
  bearerCache.clear();
}

export async function revokeAllPersonalTokens(deps: AppDeps, userId: string) {
  await deps.db
    .update(authTokens)
    .set({ revokedAt: deps.now() })
    .where(
      and(eq(authTokens.userId, userId), eq(authTokens.kind, 'mcp'), isNull(authTokens.revokedAt)),
    );
  bearerCache.clear();
}

/** /mcp bearer lookup: sha256 → live token joined to its user; cached per instance for 30 s. */
export async function lookupBearer(deps: AppDeps, raw: string): Promise<BearerContext | null> {
  if (!/^tw_(mcp|eval)_[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const key = sha256(raw).toString('hex');
  const hit = bearerCache.get(key);
  if (hit && Date.now() - hit.at < BEARER_CACHE_MS) return hit.value;
  const now = deps.now();
  const [row] = await deps.db
    .select({
      tokenId: authTokens.id,
      userId: authTokens.userId,
      kind: authTokens.kind,
      lastUsedAt: authTokens.lastUsedAt,
    })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(
      and(
        eq(authTokens.tokenHash, sha256(raw)),
        isNull(authTokens.revokedAt),
        gt(authTokens.expiresAt, now),
      ),
    );
  const value = row ? { userId: row.userId, tokenId: row.tokenId, kind: row.kind } : null;
  bearerCache.set(key, { at: Date.now(), value });
  if (bearerCache.size > 5000) bearerCache.delete(bearerCache.keys().next().value!);
  if (row && (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000)) {
    await deps.db.update(authTokens).set({ lastUsedAt: now }).where(eq(authTokens.id, row.tokenId));
  }
  return value;
}

export function clearBearerCache() {
  bearerCache.clear();
}
