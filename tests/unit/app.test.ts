import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../apps/server/src/config.js';

describe('config', () => {
  it('applies plan defaults', () => {
    const c = loadConfig({});
    expect(c.ACCESS_TTL_SECONDS).toBe(900);
    expect(c.REFRESH_IDLE_DAYS).toBe(14);
    expect(c.SESSION_MAX_DAYS).toBe(30);
    expect(c.ENFORCE_OPEN_HOURS).toBe(false);
    expect(c.ROAD_FACTOR).toBe(1.3);
  });
  it('rejects an invalid environment', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/Invalid environment/);
  });
  it('rejects short JWT secrets', () => {
    expect(() => loadConfig({ AUTH_JWT_SECRETS: 'k1:short' })).toThrow(/32/);
  });
  it('parses kid:secret pairs', () => {
    const s = 'x'.repeat(32);
    expect(
      loadConfig({ AUTH_JWT_SECRETS: `a:${s},b:${s}` }).AUTH_JWT_SECRETS.map((k) => k.kid),
    ).toEqual(['a', 'b']);
  });
});
