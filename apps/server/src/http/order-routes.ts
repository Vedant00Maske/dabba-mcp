// Checkout, orders, live events and cron (PLAN.md 9.8–9.10, 10.1).
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { requireAuth, requireLiveSession } from '../plugins/auth.js';
import { previewOrder, placeOrder } from '../modules/checkout/checkout.js';
import { cancelOrder, listOrders, reorder, trackOrder } from '../modules/orders/orders.js';
import { advanceDue } from '../modules/orders/advance.js';
import { enforceLimits } from '../modules/ratelimit/ratelimit.js';
import { runRetention } from '../modules/retention/cleanup.js';

const PreviewSchema = z
  .object({
    max_total: z.number().int().positive().optional(),
    max_eta_minutes: z.number().int().positive().optional(),
  })
  .strict();
const PlaceSchema = z
  .object({
    confirmation_id: z.string().max(100),
    acknowledged_total: z.number().int().positive().optional(),
  })
  .strict();
const CancelSchema = z.object({ reason: z.string().max(200).optional() }).strict();
const ReorderSchema = z.object({ replace_cart: z.boolean().optional() }).strict();

export function registerOrderRoutes(app: FastifyInstance, deps: AppDeps) {
  const auth = requireAuth(deps);
  const perUser = (userId: string, name: string, max: number) =>
    enforceLimits(
      deps.db,
      [{ key: `${name}:user:${userId}`, windowSeconds: 60, max }],
      deps.now(),
      deps.config.RATE_LIMITS_ENABLED,
    );

  app.post('/api/checkout/preview', { preHandler: auth }, async (req) => {
    await perUser(req.auth!.userId, 'checkout', 20);
    return previewOrder(deps, req.auth!.userId, 'web', PreviewSchema.parse(req.body ?? {}));
  });

  app.post('/api/orders', { preHandler: auth }, async (req, reply) => {
    const a = await requireLiveSession(deps, req); // placing an order is sensitive
    await perUser(a.userId, 'checkout', 20);
    const res = await placeOrder(deps, a.userId, 'web', PlaceSchema.parse(req.body));
    const view = await trackOrder(deps, a.userId, res.orderId);
    return reply
      .status(res.alreadyPlaced ? 200 : 201)
      .send({ ...view, already_placed: res.alreadyPlaced });
  });

  app.get('/api/orders', { preHandler: auth }, async (req) => listOrders(deps, req.auth!.userId));
  app.get<{ Params: { id: string } }>('/api/orders/:id', { preHandler: auth }, async (req) =>
    trackOrder(deps, req.auth!.userId, req.params.id),
  );

  app.post<{ Params: { id: string } }>(
    '/api/orders/:id/cancel',
    { preHandler: auth },
    async (req) => {
      const a = await requireLiveSession(deps, req);
      return cancelOrder(
        deps,
        a.userId,
        'web',
        req.params.id,
        CancelSchema.parse(req.body ?? {}).reason,
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/orders/:id/reorder',
    { preHandler: auth },
    async (req) =>
      reorder(deps, req.auth!.userId, 'web', {
        order_id: req.params.id,
        ...ReorderSchema.parse(req.body ?? {}),
      }),
  );

  // Live order + cart updates over SSE (9.10): ≤ EVENTS_STREAM_SECONDS, then the browser reconnects.
  app.get('/api/events', { preHandler: auth }, async (req, reply) => {
    const userId = req.auth!.userId;
    await enforceLimits(
      deps.db,
      [{ key: `events:user:${userId}`, windowSeconds: 60, max: 20 }],
      deps.now(),
      deps.config.RATE_LIMITS_ENABLED,
    );
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const send = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const known = new Map<string, string>();
    let cartVersion: number | null = null;
    let closed = false;

    const tick = async () => {
      if (closed) return;
      const moved = await advanceDue(deps.db, deps.now(), 50, userId);
      for (const t of moved) {
        send('order.status', t);
        known.set(t.order_id, t.to);
      }
      const orders = (
        await deps.db.execute<{ id: string; status: string }>(sql`
          SELECT id, status FROM orders WHERE user_id = ${userId} AND placed_at > ${new Date(deps.now().getTime() - 86_400_000).toISOString()}`)
      ).rows;
      for (const o of orders) {
        const prev = known.get(o.id);
        if (prev !== undefined && prev !== o.status)
          send('order.status', {
            order_id: o.id,
            from: prev,
            to: o.status,
            at: deps.now().toISOString(),
          });
        known.set(o.id, o.status);
      }
      const [cart] = (
        await deps.db.execute<{ version: number }>(
          sql`SELECT version FROM carts WHERE user_id = ${userId} AND status = 'active'`,
        )
      ).rows;
      const v = cart?.version ?? 0;
      if (cartVersion !== null && v !== cartVersion) send('cart.updated', { version: v });
      cartVersion = v;
    };
    const safeTick = () => tick().catch((err) => req.log.warn({ err }, 'events tick failed'));
    const poll = setInterval(safeTick, 2000);
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    const stop = () => {
      if (closed) return;
      closed = true;
      clearInterval(poll);
      clearInterval(ping);
      clearTimeout(timer);
      res.end();
    };
    const timer = setTimeout(stop, deps.config.EVENTS_STREAM_SECONDS * 1000);
    req.raw.on('close', stop);
    await safeTick();
  });

  // Vercel Cron (once a day): retention + full order sweep. Vercel sends CRON_SECRET as a bearer token.
  app.get('/api/cron/daily', async (req) => {
    const secret = deps.config.CRON_SECRET;
    const given = Buffer.from(String(req.headers.authorization ?? ''));
    const want = Buffer.from(`Bearer ${secret ?? ''}`);
    if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) {
      throw new AppError('UNAUTHENTICATED', 'Not allowed.', 401);
    }
    let advanced = 0;
    for (let i = 0; i < 100; i++) {
      const moved = await advanceDue(deps.db, deps.now(), 200);
      advanced += moved.length;
      if (!moved.length) break;
    }
    return {
      ok: true,
      advanced_transitions: advanced,
      deleted: await runRetention(deps.db, deps.now()),
    };
  });
}
