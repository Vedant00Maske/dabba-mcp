// Opportunistic order sweep (PLAN.md 9.9): after a response, at most once per interval per instance,
// advance due orders so statuses stay current even when nobody is reading them.
import { waitUntil } from '@vercel/functions';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../deps.js';
import { advanceDue } from '../modules/orders/advance.js';

export function registerSweep(app: FastifyInstance, deps: AppDeps) {
  if (!deps.config.SWEEP_ENABLED) return;
  let last = 0;
  app.addHook('onResponse', async (request) => {
    const now = Date.now();
    if (now - last < deps.config.SWEEP_MIN_INTERVAL_SECONDS * 1000) return;
    last = now;
    waitUntil(
      advanceDue(deps.db, deps.now(), 50).catch((err) =>
        request.log.warn({ err }, 'order sweep failed'),
      ),
    );
  });
}
