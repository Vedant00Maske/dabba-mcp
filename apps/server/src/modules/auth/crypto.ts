import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** Opaque token: prefix + 32 random bytes (base64url). Only its sha256 is ever stored. */
export function newOpaqueToken(prefix: 'tw_rt_' | 'tw_mcp_' | 'tw_eval_'): string {
  return prefix + randomBytes(32).toString('base64url');
}

export function sha256(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

/** AES-256-GCM, for secrets we must read back (pending confirmation tokens, PLAN.md 12.4). */
export function encryptSecret(plain: string, keyB64: string | undefined): string {
  const key = requireKey(keyB64);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(box: string, keyB64: string | undefined): string {
  const [iv, tag, body] = box.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', requireKey(keyB64), iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(body!), d.final()]).toString('utf8');
}

function requireKey(keyB64: string | undefined): Buffer {
  if (!keyB64) throw new Error('APP_ENCRYPTION_KEY is not configured');
  return Buffer.from(keyB64, 'base64');
}
