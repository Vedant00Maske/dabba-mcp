// 15-minute access JWTs (PLAN.md 9.1.1): HS256 only, known kid, iss/aud/exp checked with 30 s leeway.
import { errors, jwtVerify, SignJWT, decodeProtectedHeader } from 'jose';

export const JWT_ISS = 'twiggy';
export const JWT_AUD = 'twiggy-web';
export type JwtKey = { kid: string; secret: string };
export type AccessClaims = { userId: string; sessionId: string };
export class AccessTokenError extends Error {
  constructor(readonly reason: 'expired' | 'invalid') {
    super(reason);
  }
}

const enc = new TextEncoder();

export async function signAccessToken(
  keys: JwtKey[],
  claims: AccessClaims,
  ttlSeconds: number,
  now: Date,
): Promise<string> {
  const key = keys[0];
  if (!key) throw new Error('AUTH_JWT_SECRETS is not configured');
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({ sid: claims.sessionId, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256', kid: key.kid, typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(JWT_ISS)
    .setAudience(JWT_AUD)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttlSeconds)
    .sign(enc.encode(key.secret));
}

export async function verifyAccessToken(
  keys: JwtKey[],
  token: string,
  now: Date,
): Promise<AccessClaims> {
  let kid: string | undefined;
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== 'HS256') throw new AccessTokenError('invalid');
    kid = header.kid;
  } catch {
    throw new AccessTokenError('invalid');
  }
  const key = keys.find((k) => k.kid === kid);
  if (!key) throw new AccessTokenError('invalid');
  try {
    const { payload } = await jwtVerify(token, enc.encode(key.secret), {
      algorithms: ['HS256'],
      issuer: JWT_ISS,
      audience: JWT_AUD,
      clockTolerance: 30,
      currentDate: now,
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    if (payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub)
      throw new AccessTokenError('invalid');
    return { userId: payload.sub, sessionId: payload.sid };
  } catch (e) {
    if (e instanceof AccessTokenError) throw e;
    if (e instanceof errors.JWTExpired) throw new AccessTokenError('expired');
    throw new AccessTokenError('invalid');
  }
}
