// Cart routes (PLAN.md 10.1). Web channel: warnings are acknowledged only via /cart/acknowledge.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { requireAuth } from '../plugins/auth.js';
import {
  addToCart,
  clearCart,
  resolveWarningAck,
  updateCartItem,
  viewCart,
} from '../modules/cart/cart.js';

const DishId = z.string().regex(/^D\d{4}$/, 'Dish ids look like D0001.');
const AddSchema = z
  .object({
    dish_id: DishId,
    quantity: z.number().int().min(1).max(20).default(1),
    acknowledge_warnings: z.array(z.string().max(60)).max(10).optional(),
  })
  .strict();
const PatchSchema = z
  .object({
    quantity: z.number().int().min(0).max(20).optional(),
    replace_with_dish_id: DishId.optional(),
    acknowledge_warnings: z.array(z.string().max(60)).max(10).optional(),
  })
  .strict();
const AckSchema = z
  .object({ ack_id: z.uuid(), decision: z.enum(['add', 'decline']).default('add') })
  .strict();

export function registerCartRoutes(app: FastifyInstance, deps: AppDeps) {
  const auth = requireAuth(deps);
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/cart')) reply.header('cache-control', 'private, no-store');
  });

  app.get('/api/cart', { preHandler: auth }, async (req) => viewCart(deps, req.auth!.userId));
  app.delete('/api/cart', { preHandler: auth }, async (req) =>
    clearCart(deps, req.auth!.userId, 'web'),
  );
  app.post('/api/cart/items', { preHandler: auth }, async (req) =>
    addToCart(deps, req.auth!.userId, 'web', AddSchema.parse(req.body)),
  );
  app.patch<{ Params: { dishId: string } }>(
    '/api/cart/items/:dishId',
    { preHandler: auth },
    async (req) =>
      updateCartItem(deps, req.auth!.userId, 'web', {
        dish_id: DishId.parse(req.params.dishId),
        ...PatchSchema.parse(req.body),
      }),
  );
  app.delete<{ Params: { dishId: string } }>(
    '/api/cart/items/:dishId',
    { preHandler: auth },
    async (req) =>
      updateCartItem(deps, req.auth!.userId, 'web', {
        dish_id: DishId.parse(req.params.dishId),
        quantity: 0,
      }),
  );
  app.post('/api/cart/acknowledge', { preHandler: auth }, async (req) => {
    const body = AckSchema.parse(req.body);
    return resolveWarningAck(deps, req.auth!.userId, body.ack_id, body.decision);
  });
}
