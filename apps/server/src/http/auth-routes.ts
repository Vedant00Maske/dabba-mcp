// /api/auth/* and /api/me/* (PLAN.md 9.1, 9.2, 10.1).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '@twiggy/db';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import {
  clearSessionCookies,
  REFRESH_COOKIE,
  requireAuth,
  requireLiveSession,
  setSessionCookies,
} from '../plugins/auth.js';
import { sha256Hex } from '../modules/auth/crypto.js';
import { hashPassword, isCommonPassword, verifyPassword } from '../modules/auth/passwords.js';
import {
  listSessions,
  reissueSession,
  revokeAllSessions,
  revokeSession,
  rotateRefreshToken,
  startSession,
} from '../modules/auth/sessions.js';
import {
  createPersonalToken,
  listPersonalTokens,
  revokeAllPersonalTokens,
  revokePersonalToken,
} from '../modules/auth/tokens.js';
import { enforceLimits, hitLimit, peekLimit } from '../modules/ratelimit/ratelimit.js';
import { cleanUserText, normaliseCity, normaliseDiet } from '../modules/profile/normalise.js';
import {
  createUser,
  findUserByEmail,
  loadProfile,
  profileView,
  unsupportedCity,
  updateProfile,
} from '../modules/profile/service.js';

const Location = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .strict();
const Password = z.string().min(10, 'Use at least 10 characters.').max(128);
const SignupSchema = z
  .object({
    email: z.email().max(254),
    password: Password,
    display_name: z.string().max(60).optional(),
    city: z.string().max(40),
    diet: z.string().max(20),
    allergens: z.array(z.string().max(40)).max(20).default([]),
    default_budget: z.number().int().min(50).max(100000).optional(),
    address_line: z.string().max(200).optional(),
    location: Location.optional(),
  })
  .strict();
const LoginSchema = z
  .object({ email: z.string().max(254), password: z.string().max(128) })
  .strict();
const PatchMeSchema = z
  .object({
    display_name: z.string().max(60).nullable().optional(),
    city: z.string().max(40).optional(),
    address_line: z.string().max(200).nullable().optional(),
    location: Location.nullable().optional(),
    diet: z.string().max(20).optional(),
    allergens: z.array(z.string().max(40)).max(20).optional(),
    default_budget: z.number().int().min(50).max(100000).optional(),
    memory_enabled: z.boolean().optional(),
  })
  .strict();
const PasswordChangeSchema = z
  .object({ current_password: z.string().max(128), new_password: Password })
  .strict();
const TokenCreateSchema = z.object({ label: z.string().max(60).optional() }).strict();

const MIN = 60;
const HOUR = 3600;

function deviceLabel(req: FastifyRequest): string | null {
  const ua = req.headers['user-agent'];
  return ua ? cleanUserText(ua, 100) : null;
}

function parseDiet(raw: string) {
  const d = normaliseDiet(raw);
  if (!d)
    throw new AppError(
      'VALIDATION_FAILED',
      'diet must be one of veg, jain, eggetarian, nonveg.',
      400,
      { field: 'diet' },
    );
  return d;
}
function parseCity(raw: string) {
  const c = normaliseCity(raw);
  if (!c) throw unsupportedCity(raw);
  return c;
}
function rejectCommon(pw: string) {
  if (isCommonPassword(pw))
    throw new AppError('WEAK_PASSWORD', 'That password is too common. Choose another.', 400, {
      field: 'password',
    });
}

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps) {
  const auth = requireAuth(deps);
  const limits = (list: Parameters<typeof enforceLimits>[1]) =>
    enforceLimits(deps.db, list, deps.now(), deps.config.RATE_LIMITS_ENABLED);

  app.post('/api/auth/signup', async (req, reply) => {
    await limits([{ key: `signup:ip:${req.ip}`, windowSeconds: HOUR, max: 5 }]);
    const body = SignupSchema.parse(req.body);
    const city = parseCity(body.city);
    const diet = parseDiet(body.diet);
    rejectCommon(body.password);
    if (await findUserByEmail(deps.db, body.email)) {
      throw new AppError(
        'EMAIL_TAKEN',
        'An account with this email already exists. Log in instead.',
        409,
      );
    }
    const passwordHash = await hashPassword(body.password);
    const { userId, droppedAllergens } = await createUser(deps.db, {
      kind: 'regular',
      email: body.email.trim(),
      passwordHash,
      displayName: body.display_name ? cleanUserText(body.display_name, 60) : null,
      city,
      diet,
      allergens: body.allergens,
      defaultBudget: body.default_budget,
      addressLine: body.address_line ? cleanUserText(body.address_line, 200) : null,
      lat: body.location?.lat ?? null,
      lng: body.location?.lng ?? null,
    }).catch((e: { code?: string }) => {
      if (e.code === '23505')
        throw new AppError(
          'EMAIL_TAKEN',
          'An account with this email already exists. Log in instead.',
          409,
        );
      throw e;
    });
    const tokens = await startSession(deps, userId, deviceLabel(req));
    setSessionCookies(reply, deps.config, tokens, deps.now());
    return reply.status(201).send({
      ok: true,
      profile: profileView(await loadProfile(deps.db, userId)),
      dropped_allergens: droppedAllergens,
    });
  });

  app.post('/api/auth/login', async (req, reply) => {
    await limits([
      { key: `login:ip:${req.ip}:min`, windowSeconds: MIN, max: 5 },
      { key: `login:ip:${req.ip}:hour`, windowSeconds: HOUR, max: 20 },
    ]);
    const body = LoginSchema.parse(req.body);
    const failKey = {
      key: `login:email:${sha256Hex(body.email.trim().toLowerCase())}:fail`,
      windowSeconds: 15 * MIN,
      max: 5,
    };
    if (
      deps.config.RATE_LIMITS_ENABLED &&
      (await peekLimit(deps.db, failKey, deps.now())) >= failKey.max
    ) {
      throw new AppError(
        'RATE_LIMITED',
        'Too many failed attempts for this account. Try again in 15 minutes.',
        429,
        {},
        true,
      );
    }
    const user = await findUserByEmail(deps.db, body.email.trim());
    const ok = await verifyPassword(user?.passwordHash ?? null, body.password);
    if (!user || !ok) {
      await hitLimit(deps.db, failKey, deps.now());
      throw new AppError('INVALID_CREDENTIALS', 'Email or password is wrong.', 401);
    }
    const tokens = await startSession(deps, user.id, deviceLabel(req));
    setSessionCookies(reply, deps.config, tokens, deps.now());
    return { ok: true, profile: profileView(await loadProfile(deps.db, user.id)) };
  });

  app.post('/api/auth/refresh', async (req, reply) => {
    await limits([{ key: `refresh:ip:${req.ip}`, windowSeconds: MIN, max: 30 }]);
    const raw = req.cookies[REFRESH_COOKIE];
    if (!raw) throw new AppError('UNAUTHENTICATED', 'Please log in.', 401);
    const res = await rotateRefreshToken(deps, raw);
    if (res.kind === 'race')
      throw new AppError('REFRESH_RACE', 'Another tab just refreshed; retry.', 409, {}, true);
    if (res.kind !== 'ok') {
      clearSessionCookies(reply);
      throw new AppError(
        res.kind === 'reuse' ? 'REFRESH_REUSE' : 'UNAUTHENTICATED',
        'Please log in again.',
        401,
      );
    }
    setSessionCookies(reply, deps.config, res.tokens, deps.now());
    return { ok: true };
  });

  app.post('/api/auth/logout', { preHandler: auth }, async (req, reply) => {
    await revokeSession(deps, req.auth!.userId, req.auth!.sessionId, 'logout');
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.post('/api/auth/logout-all', { preHandler: auth }, async (req, reply) => {
    const a = await requireLiveSession(deps, req);
    await revokeAllSessions(deps, a.userId, 'logout_all');
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.get('/api/me', { preHandler: auth }, async (req) => ({
    ok: true,
    profile: profileView(await loadProfile(deps.db, req.auth!.userId)),
  }));

  app.patch('/api/me', { preHandler: auth }, async (req) => {
    const body = PatchMeSchema.parse(req.body);
    // Changing diet or allergens is safety-relevant: the session must be live right now.
    if (body.diet !== undefined || body.allergens !== undefined)
      await requireLiveSession(deps, req);
    const { profile, droppedAllergens } = await updateProfile(deps, req.auth!.userId, {
      displayName:
        body.display_name === undefined
          ? undefined
          : body.display_name && cleanUserText(body.display_name, 60),
      city: body.city === undefined ? undefined : parseCity(body.city),
      addressLine:
        body.address_line === undefined
          ? undefined
          : body.address_line && cleanUserText(body.address_line, 200),
      lat: body.location === undefined ? undefined : (body.location?.lat ?? null),
      lng: body.location === undefined ? undefined : (body.location?.lng ?? null),
      diet: body.diet === undefined ? undefined : parseDiet(body.diet),
      allergens: body.allergens,
      defaultBudget: body.default_budget,
      memoryEnabled: body.memory_enabled,
    });
    return { ok: true, profile: profileView(profile), dropped_allergens: droppedAllergens };
  });

  app.get('/api/me/sessions', { preHandler: auth }, async (req) => ({
    ok: true,
    sessions: await listSessions(deps, req.auth!.userId, req.auth!.sessionId),
  }));

  app.delete<{ Params: { id: string } }>(
    '/api/me/sessions/:id',
    { preHandler: auth },
    async (req) => {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success || !(await revokeSession(deps, req.auth!.userId, id.data, 'logout'))) {
        throw new AppError('NOT_FOUND', 'Session not found.', 404);
      }
      return { ok: true };
    },
  );

  app.post('/api/me/password', { preHandler: auth }, async (req, reply) => {
    const a = await requireLiveSession(deps, req);
    const body = PasswordChangeSchema.parse(req.body);
    const [u] = await deps.db
      .select({ hash: users.passwordHash })
      .from(users)
      .where(eq(users.id, a.userId));
    if (!(await verifyPassword(u?.hash ?? null, body.current_password))) {
      throw new AppError('INVALID_CREDENTIALS', 'Current password is wrong.', 401);
    }
    rejectCommon(body.new_password);
    await deps.db
      .update(users)
      .set({ passwordHash: await hashPassword(body.new_password), updatedAt: deps.now() })
      .where(eq(users.id, a.userId));
    await revokeAllSessions(deps, a.userId, 'password_change', a.sessionId);
    setSessionCookies(
      reply,
      deps.config,
      await reissueSession(deps, a.userId, a.sessionId),
      deps.now(),
    );
    return { ok: true };
  });

  app.get('/api/me/tokens', { preHandler: auth }, async (req) => ({
    ok: true,
    tokens: await listPersonalTokens(deps, req.auth!.userId),
  }));

  app.post('/api/me/tokens', { preHandler: auth }, async (req, reply) => {
    const a = await requireLiveSession(deps, req);
    const body = TokenCreateSchema.parse(req.body ?? {});
    const t = await createPersonalToken(
      deps,
      a.userId,
      body.label ? cleanUserText(body.label, 60) : null,
    );
    return reply.status(201).send({
      ok: true,
      ...t,
      note: 'Shown once. Use it as: Authorization: Bearer <token> on /mcp.',
    });
  });

  app.delete<{ Params: { id: string } }>(
    '/api/me/tokens/:id',
    { preHandler: auth },
    async (req) => {
      const a = await requireLiveSession(deps, req);
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) throw new AppError('NOT_FOUND', 'Token not found.', 404);
      await revokePersonalToken(deps, a.userId, id.data);
      return { ok: true };
    },
  );

  app.delete('/api/me/tokens', { preHandler: auth }, async (req) => {
    const a = await requireLiveSession(deps, req);
    await revokeAllPersonalTokens(deps, a.userId);
    return { ok: true };
  });
}
