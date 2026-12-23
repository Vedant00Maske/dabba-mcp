// Builds real dependencies from the environment (used by index.ts and local.ts).
import { createDb } from '@twiggy/db';
import { loadConfig } from './config.js';
import type { AppDeps } from './deps.js';
import { createCatalogue } from './modules/catalogue/catalogue.js';
import { createContextService } from './modules/context/context.js';
import snapshot from '../generated/catalogue.js';

export function createDeps(): AppDeps {
  const config = loadConfig();
  if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!config.AUTH_JWT_SECRETS.length) throw new Error('AUTH_JWT_SECRETS is required');
  const catalogue = createCatalogue(snapshot);
  return {
    config,
    db: createDb(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX }),
    catalogue,
    now: () => new Date(),
    context: createContextService({ cities: catalogue.cities, pin: config.CONTEXT_PIN }),
  };
}
