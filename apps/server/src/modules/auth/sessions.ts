// Web sessions with rotating refresh tokens and reuse detection (PLAN.md 9.1.2).
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { authSessions, refreshTokens } from '@twiggy/db';
import type { AppDeps } from '../../deps.js';
import { writeAudit } from '../audit/audit.js';
import { newOpaqueToken, sha256 } from './crypto.js';
import { signAccessToken } from './jwt.js';

const DAY = 86_400_000;
export type IssuedTokens = {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
};

function refreshExpiry(deps: AppDeps, now: Date, sessionExpires: Date): Date {
  return new Date(
    Math.min(now.getTime() + deps.config.REFRESH_IDLE_DAYS * DAY, sessionExpires.getTime()),
  );
}

async function access(deps: AppDeps, userId: string, sessionId: string, now: Date) {
  return signAccessToken(
    deps.config.AUTH_JWT_SECRETS,
    { userId, sessionId },
    deps.config.ACCESS_TTL_SECONDS,
    now,
  );
}

export async function startSession(
  deps: AppDeps,
  userId: string,
  deviceLabel: string | null,
): Promise<IssuedTokens> {
  const now = deps.now();
  const sessionExpires = new Date(now.getTime() + deps.config.SESSION_MAX_DAYS * DAY);
  const refreshToken = newOpaqueToken('tw_rt_');
  const refreshExpiresAt = refreshExpiry(deps, now, sessionExpires);
  const sessionId = await deps.db.transaction(async (tx) => {
    const [s] = await tx
      .insert(authSessions)
      .values({
        userId,
        deviceLabel: deviceLabel?.slice(0, 100) ?? null,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: sessionExpires,
      })
      .returning({ id: authSessions.id });
    await tx.insert(refreshTokens).values({
      sessionId: s!.id,
      tokenHash: sha256(refreshToken),
      issuedAt: now,
      expiresAt: refreshExpiresAt,
    });
    // Cap active sessions: revoke the oldest beyond the limit.
    const active = await tx
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.userId, userId),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, now),
        ),
      )
      .orderBy(asc(authSessions.createdAt), asc(authSessions.id));
    const excess = active.length - deps.config.MAX_SESSIONS_PER_USER;
    for (const old of active.slice(0, Math.max(0, excess))) {
      await tx
        .update(authSessions)
        .set({ revokedAt: now, revokeReason: 'session_cap' })
        .where(eq(authSessions.id, old.id));
    }
    return s!.id;
  });
  return {
    sessionId,
    refreshToken,
    refreshExpiresAt,
    accessToken: await access(deps, userId, sessionId, now),
  };
}

export type RefreshResult =
  | { kind: 'ok'; tokens: IssuedTokens; userId: string }
  | { kind: 'invalid' }
  | { kind: 'race' }
  | { kind: 'reuse'; userId: string };

export async function rotateRefreshToken(deps: AppDeps, rawToken: string): Promise<RefreshResult> {
  const now = deps.now();
  const result = await deps.db.transaction(
    async (
      tx,
    ): Promise<
      | RefreshResult
      | {
          kind: 'rotated';
          userId: string;
          sessionId: string;
          refreshToken: string;
          refreshExpiresAt: Date;
        }
    > => {
      const rows = await tx.execute<{
        token_id: string;
        token_expires: Date;
        used_at: Date | null;
        session_id: string;
        user_id: string;
        revoked_at: Date | null;
        session_expires: Date;
      }>(sql`
      SELECT rt.id AS token_id, rt.expires_at AS token_expires, rt.used_at, s.id AS session_id, s.user_id,
             s.revoked_at, s.expires_at AS session_expires
      FROM refresh_tokens rt JOIN auth_sessions s ON s.id = rt.session_id
      WHERE rt.token_hash = ${sha256(rawToken)}
      FOR UPDATE OF rt, s`);
      const row = rows.rows[0];
      if (!row) return { kind: 'invalid' };
      const sessionExpires = new Date(row.session_expires);
      if (row.revoked_at || sessionExpires <= now) return { kind: 'invalid' };
      if (new Date(row.token_expires) <= now) return { kind: 'invalid' };
      if (row.used_at) {
        const age = (now.getTime() - new Date(row.used_at).getTime()) / 1000;
        if (age < deps.config.REFRESH_REUSE_GRACE_SECONDS) return { kind: 'race' };
        // A used token came back: someone holds a stale copy. End the whole session.
        await tx
          .update(authSessions)
          .set({ revokedAt: now, revokeReason: 'reuse_detected' })
          .where(eq(authSessions.id, row.session_id));
        return { kind: 'reuse', userId: row.user_id };
      }
      const refreshToken = newOpaqueToken('tw_rt_');
      const refreshExpiresAt = refreshExpiry(deps, now, sessionExpires);
      const [next] = await tx
        .insert(refreshTokens)
        .values({
          sessionId: row.session_id,
          tokenHash: sha256(refreshToken),
          issuedAt: now,
          expiresAt: refreshExpiresAt,
        })
        .returning({ id: refreshTokens.id });
      await tx
        .update(refreshTokens)
        .set({ usedAt: now, replacedBy: next!.id })
        .where(eq(refreshTokens.id, row.token_id));
      await tx
        .update(authSessions)
        .set({ lastUsedAt: now })
        .where(eq(authSessions.id, row.session_id));
      return {
        kind: 'rotated',
        userId: row.user_id,
        sessionId: row.session_id,
        refreshToken,
        refreshExpiresAt,
      };
    },
  );

  if (result.kind === 'reuse') {
    await writeAudit(deps.db, {
      userId: result.userId,
      source: 'rest',
      action: 'auth_refresh',
      outcome: 'blocked',
      code: 'REFRESH_REUSE',
    });
    return result;
  }
  if (result.kind !== 'rotated') return result;
  return {
    kind: 'ok',
    userId: result.userId,
    tokens: {
      sessionId: result.sessionId,
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt,
      accessToken: await access(deps, result.userId, result.sessionId, now),
    },
  };
}

type RevokeReason = 'logout' | 'logout_all' | 'password_change' | 'session_cap' | 'admin';

export async function revokeSession(
  deps: AppDeps,
  userId: string,
  sessionId: string,
  reason: RevokeReason,
): Promise<boolean> {
  const res = await deps.db
    .update(authSessions)
    .set({ revokedAt: deps.now(), revokeReason: reason })
    .where(
      and(
        eq(authSessions.id, sessionId),
        eq(authSessions.userId, userId),
        isNull(authSessions.revokedAt),
      ),
    )
    .returning({ id: authSessions.id });
  return res.length > 0;
}

export async function revokeAllSessions(
  deps: AppDeps,
  userId: string,
  reason: RevokeReason,
  exceptSessionId?: string,
) {
  const conds = [eq(authSessions.userId, userId), isNull(authSessions.revokedAt)];
  if (exceptSessionId) conds.push(sql`${authSessions.id} <> ${exceptSessionId}`);
  await deps.db
    .update(authSessions)
    .set({ revokedAt: deps.now(), revokeReason: reason })
    .where(and(...conds));
}

/** New refresh + access tokens for an existing session; all its unused refresh tokens are retired. */
export async function reissueSession(
  deps: AppDeps,
  userId: string,
  sessionId: string,
): Promise<IssuedTokens> {
  const now = deps.now();
  const refreshToken = newOpaqueToken('tw_rt_');
  const refreshExpiresAt = await deps.db.transaction(async (tx) => {
    const [s] = await tx
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.id, sessionId));
    const exp = refreshExpiry(deps, now, s!.expiresAt);
    await tx
      .update(refreshTokens)
      .set({ usedAt: now })
      .where(and(eq(refreshTokens.sessionId, sessionId), isNull(refreshTokens.usedAt)));
    await tx
      .insert(refreshTokens)
      .values({ sessionId, tokenHash: sha256(refreshToken), issuedAt: now, expiresAt: exp });
    return exp;
  });
  return {
    sessionId,
    refreshToken,
    refreshExpiresAt,
    accessToken: await access(deps, userId, sessionId, now),
  };
}

/** Sensitive actions re-check the session in the database (revocation takes effect immediately). */
export async function isSessionActive(
  deps: AppDeps,
  sessionId: string,
  userId: string,
): Promise<boolean> {
  const [s] = await deps.db
    .select({ revokedAt: authSessions.revokedAt, expiresAt: authSessions.expiresAt })
    .from(authSessions)
    .where(and(eq(authSessions.id, sessionId), eq(authSessions.userId, userId)));
  return Boolean(s && !s.revokedAt && s.expiresAt > deps.now());
}

export async function listSessions(deps: AppDeps, userId: string, currentSessionId: string) {
  const rows = await deps.db
    .select()
    .from(authSessions)
    .where(
      and(
        eq(authSessions.userId, userId),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, deps.now()),
      ),
    )
    .orderBy(asc(authSessions.createdAt));
  return rows.map((s) => ({
    id: s.id,
    device: s.deviceLabel,
    created_at: s.createdAt.toISOString(),
    last_used_at: s.lastUsedAt.toISOString(),
    current: s.id === currentSessionId,
  }));
}
