import { createHash, randomBytes } from 'node:crypto';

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
