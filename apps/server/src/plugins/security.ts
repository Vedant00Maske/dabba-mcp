// Security headers (14.3) and CSRF controls (14.6): every state-changing /api request needs an allowed
// Origin and, when it has a body, Content-Type application/json. /mcp has its own checks (M4).
import helmet from '@fastify/helmet';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { AppError } from '../lib/errors.js';

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// Public machine endpoints (graders, Vercel Cron) don't come from browsers.
const ORIGIN_EXEMPT = ['/api/eval/token', '/api/cron/'];

export async function registerSecurity(app: FastifyInstance, config: Config) {
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('permissions-policy', 'microphone=(self), geolocation=(self), camera=()');
  });

  const allowed = new Set(config.ALLOWED_ORIGINS);
  app.addHook('preHandler', async (request) => {
    if (!STATE_CHANGING.has(request.method) || !request.url.startsWith('/api/')) return;
    if (ORIGIN_EXEMPT.some((p) => request.url.startsWith(p))) return;
    let origin = request.headers.origin;
    if (!origin && request.headers.referer) {
      try {
        origin = new URL(request.headers.referer).origin;
      } catch {
        origin = undefined;
      }
    }
    if (!origin || !allowed.has(origin)) {
      throw new AppError('ORIGIN_REJECTED', 'Request origin not allowed.', 403);
    }
    const hasBody =
      Number(request.headers['content-length'] ?? 0) > 0 || request.headers['transfer-encoding'];
    if (hasBody && !String(request.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new AppError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Send JSON (Content-Type: application/json).',
        415,
      );
    }
  });
}
