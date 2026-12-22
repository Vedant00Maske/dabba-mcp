// POST /api/eval/token — the fixed grading contract (PLAN.md 10.2). Lenient on unknown fields.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { createEvalToken } from '../modules/auth/tokens.js';
import { enforceLimits } from '../modules/ratelimit/ratelimit.js';
import { normaliseCity, normaliseDiet } from '../modules/profile/normalise.js';
import {
  cleanupExpiredEvalUsers,
  createUser,
  unsupportedCity,
} from '../modules/profile/service.js';

const EvalBodySchema = z.object({
  diet: z.string().max(20),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  city: z.string().max(40),
  budget: z.coerce.number().int().min(50).max(100000).optional(),
}); // not strict: unknown fields are ignored (and logged)

export function registerEvalRoutes(app: FastifyInstance, deps: AppDeps) {
  app.post('/api/eval/token', async (req, reply) => {
    if (!deps.config.EVAL_TOKEN_ENABLED) throw new AppError('NOT_FOUND', 'No such route.', 404);
    await enforceLimits(
      deps.db,
      [{ key: `eval:ip:${req.ip}`, windowSeconds: 3600, max: 60 }],
      deps.now(),
      deps.config.RATE_LIMITS_ENABLED,
    );
    const body = EvalBodySchema.parse(req.body ?? {});
    const extra = Object.keys((req.body ?? {}) as object).filter(
      (k) => !['diet', 'allergens', 'city', 'budget'].includes(k),
    );
    if (extra.length) req.log.info({ extra }, 'eval token: ignored unknown fields');
    const diet = normaliseDiet(body.diet);
    if (!diet)
      throw new AppError(
        'VALIDATION_FAILED',
        'diet must be one of veg, jain, eggetarian, nonveg.',
        400,
        { field: 'diet' },
      );
    const city = normaliseCity(body.city);
    if (!city) throw unsupportedCity(body.city);

    const now = deps.now();
    const token = await deps.db.transaction(async (tx) => {
      const { userId } = await createUser(tx, {
        kind: 'eval',
        city,
        diet,
        allergens: body.allergens ?? [],
        defaultBudget: body.budget ?? 500,
        expiresAt: new Date(now.getTime() + deps.config.EVAL_TOKEN_TTL_HOURS * 3_600_000),
      });
      return createEvalToken(deps, userId, tx);
    });
    await cleanupExpiredEvalUsers(deps.db, now).catch((e) =>
      req.log.warn({ err: e }, 'eval cleanup failed'),
    );
    return reply.status(200).send({ token });
  });
}
