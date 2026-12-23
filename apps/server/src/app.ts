import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppDeps } from './deps.js';
import { registerErrorHandling } from './plugins/errors.js';
import { registerSecurity } from './plugins/security.js';
import { registerAuthRoutes } from './http/auth-routes.js';
import { registerCartRoutes } from './http/cart-routes.js';
import { registerCatalogueRoutes } from './http/catalogue-routes.js';
import { registerEvalRoutes } from './http/eval-routes.js';
import { registerOrderRoutes } from './http/order-routes.js';
import { registerMcpRoutes } from './http/mcp-routes.js';
import { registerChatRoutes } from './http/chat-routes.js';
import { registerSweep } from './plugins/sweep.js';

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: deps.config.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.token',
          '*.password',
          '*.current_password',
          '*.new_password',
          '*.confirmation_id',
        ],
        censor: '[redacted]',
      },
    },
    trustProxy: true, // Vercel sets x-forwarded-for; per-IP limits need the real client IP
    bodyLimit: 32 * 1024,
    requestTimeout: 15_000,
  });
  registerErrorHandling(app);
  await app.register(cookie);
  await registerSecurity(app, deps.config);
  registerAuthRoutes(app, deps);
  registerEvalRoutes(app, deps);
  registerCatalogueRoutes(app, deps);
  registerCartRoutes(app, deps);
  registerOrderRoutes(app, deps);
  registerMcpRoutes(app, deps);
  registerChatRoutes(app, deps);
  registerSweep(app, deps);
  return app;
}
