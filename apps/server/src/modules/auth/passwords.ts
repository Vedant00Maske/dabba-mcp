// Argon2id (memory 19 MiB, 2 iterations, parallelism 1) + a 10k common-password list (PLAN.md 9.1.2).
import { hash, verify } from '@node-rs/argon2';
import common from './data/common-passwords.json' with { type: 'json' };

const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const COMMON = new Set<string>(common as string[]);
let dummyHash: Promise<string> | null = null;

export const hashPassword = (pw: string) => hash(pw, OPTS);

export async function verifyPassword(stored: string | null, pw: string): Promise<boolean> {
  // Unknown email: verify against a dummy hash so the timing looks the same.
  dummyHash ??= hash('dummy-password-for-timing', OPTS);
  const target = stored ?? (await dummyHash);
  try {
    const ok = await verify(target, pw);
    return stored !== null && ok;
  } catch {
    return false;
  }
}

export function isCommonPassword(pw: string): boolean {
  return COMMON.has(pw.toLowerCase());
}
