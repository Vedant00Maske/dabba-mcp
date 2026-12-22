// REST auth: cookies only (PLAN.md 9.1.1 channel separation). Bearer tokens never authenticate REST.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { AccessTokenError, verifyAccessToken } from '../modules/auth/jwt.js';
import { isSessionActive, type IssuedTokens } from '../modules/auth/sessions.js';

export const ACCESS_COOKIE = '__Host-tw_at';
export const REFRESH_COOKIE = '__Secure-tw_rt';
export const REFRESH_PATH = '/api/auth';

export type WebAuth = { userId: string; sessionId: string; channel: 'web' };

declare module 'fastify' {
  interface FastifyRequest {
    auth?: WebAuth;
  }
}

export function setSessionCookies(reply: FastifyReply, config: Config, t: IssuedTokens, now: Date) {
  reply.setCookie(ACCESS_COOKIE, t.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: config.ACCESS_TTL_SECONDS,
  });
  reply.setCookie(REFRESH_COOKIE, t.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: REFRESH_PATH,
    maxAge: Math.max(1, Math.floor((t.refreshExpiresAt.getTime() - now.getTime()) / 1000)),
  });
}

export function clearSessionCookies(reply: FastifyReply) {
  reply.clearCookie(ACCESS_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
  reply.clearCookie(REFRESH_COOKIE, {
    path: REFRESH_PATH,
    secure: true,
    httpOnly: true,
    sameSite: 'strict',
  });
}

/** preHandler: verifies the access JWT (no database query). */
export function requireAuth(deps: AppDeps) {
  return async (request: FastifyRequest) => {
    const token = request.cookies[ACCESS_COOKIE];
    if (!token) throw new AppError('UNAUTHENTICATED', 'Please log in.', 401);
    try {
      const claims = await verifyAccessToken(deps.config.AUTH_JWT_SECRETS, token, deps.now());
      request.auth = { ...claims, channel: 'web' };
    } catch (e) {
      if (e instanceof AccessTokenError && e.reason === 'expired') {
        throw new AppError('ACCESS_EXPIRED', 'Session token expired; refresh it.', 401, {}, true);
      }
      throw new AppError('UNAUTHENTICATED', 'Please log in.', 401);
    }
  };
}

/** For sensitive actions: the session must still be live in the database. */
export async function requireLiveSession(deps: AppDeps, request: FastifyRequest): Promise<WebAuth> {
  const auth = request.auth!;
  if (!(await isSessionActive(deps, auth.sessionId, auth.userId))) {
    throw new AppError('SESSION_REVOKED', 'This session has ended. Please log in again.', 401);
  }
  return auth;
}
