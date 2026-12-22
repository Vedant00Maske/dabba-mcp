// POST /mcp: Streamable HTTP, stateless, bearer-only (PLAN.md 11.1). GET/DELETE → 405.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { lookupBearer } from '../modules/auth/tokens.js';
import { enforceLimits } from '../modules/ratelimit/ratelimit.js';
import { buildMcpServer } from '../mcp/server.js';

function unauthorized(reply: FastifyReply, code: 'AUTH_REQUIRED' | 'AUTH_INVALID') {
  return reply
    .status(401)
    .header('www-authenticate', 'Bearer')
    .send({
      ok: false,
      error: {
        code,
        message:
          code === 'AUTH_REQUIRED'
            ? 'Send Authorization: Bearer <token>.'
            : 'Token is invalid, expired or revoked.',
        details: {},
        retryable: false,
      },
    });
}

export function registerMcpRoutes(app: FastifyInstance, deps: AppDeps) {
  const origins = new Set(deps.config.ALLOWED_ORIGINS);
  const hosts = new Set(deps.config.ALLOWED_HOSTS);

  // DNS-rebinding defence (MCP spec): browser Origins must be ours; Host must be ours.
  const checkOrigin = async (req: FastifyRequest) => {
    const origin = req.headers.origin;
    if (origin !== undefined && !origins.has(origin))
      throw new AppError('ORIGIN_REJECTED', 'Request origin not allowed.', 403);
    if (!hosts.has(String(req.headers.host ?? '')))
      throw new AppError('HOST_REJECTED', 'Unknown host.', 403);
  };

  app.post('/mcp', { bodyLimit: 64 * 1024, preHandler: checkOrigin }, async (req, reply) => {
    const header = req.headers.authorization;
    if (!header) return unauthorized(reply, 'AUTH_REQUIRED');
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    const bearer = m ? await lookupBearer(deps, m[1]!) : null;
    if (!bearer) return unauthorized(reply, 'AUTH_INVALID');
    await enforceLimits(
      deps.db,
      [{ key: `mcp:token:${bearer.tokenId}`, windowSeconds: 60, max: 120 }],
      deps.now(),
      deps.config.RATE_LIMITS_ENABLED,
    );

    const server = buildMcpServer(deps, { userId: bearer.userId, channel: 'mcp' });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  const notAllowed = async (_req: FastifyRequest, reply: FastifyReply) =>
    reply
      .status(405)
      .header('allow', 'POST')
      .send({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed: this server is stateless.' },
        id: null,
      });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
