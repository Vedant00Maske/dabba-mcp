// Genie chat (PLAN.md 12.7, 10.1): POST /api/chat streams one turn as SSE; conversations history/delete.
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { conversations, messages } from '@twiggy/db';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';
import { enforceLimits } from '../modules/ratelimit/ratelimit.js';
import { refData, runTurn, startTurn, type ChatInput } from '../genie/turn.js';
import { tokenIds } from '../genie/refs.js';

const ChatSchema = z
  .object({
    conversation_id: z.uuid().optional(),
    input: z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(2000) }).strict(),
      z
        .object({
          type: z.literal('action'),
          action: z.enum([
            'confirm_order',
            'cancel_preview',
            'warning_resolved',
            'quick_reply',
            'remove_constraint',
          ]),
          ref: z.string().max(100).optional(),
          value: z.string().max(200).optional(),
        })
        .strict(),
    ]),
  })
  .strict();

const UUID = z.uuid();

export function registerChatRoutes(app: FastifyInstance, deps: AppDeps) {
  const auth = requireAuth(deps);

  app.post('/api/chat', { preHandler: auth }, async (req, reply) => {
    const body = ChatSchema.parse(req.body);
    const userId = req.auth!.userId;
    await enforceLimits(
      deps.db,
      [
        { key: `chat:user:${userId}:min`, windowSeconds: 60, max: 15 },
        {
          key: `chat:user:${userId}:day`,
          windowSeconds: 86_400,
          max: deps.config.CHAT_DAILY_QUOTA,
        },
      ],
      deps.now(),
      deps.config.RATE_LIMITS_ENABLED,
    );
    const turn = await startTurn(deps, userId, body.conversation_id); // 404 / 409 as plain JSON

    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const emit = (event: string, data: unknown) => {
      if (!reply.raw.writableEnded)
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    try {
      await runTurn(deps, userId, turn, body.input as ChatInput, emit);
    } catch (e) {
      req.log.error({ err: e }, 'chat turn failed'); // already reported to the client as an error event
    } finally {
      reply.raw.end();
    }
  });

  app.get('/api/conversations', { preHandler: auth }, async (req) => {
    const rows = await deps.db
      .select({
        id: conversations.id,
        title: conversations.title,
        updated_at: conversations.updatedAt,
      })
      .from(conversations)
      .where(eq(conversations.userId, req.auth!.userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(50);
    return { ok: true, conversations: rows };
  });

  app.get<{ Params: { id: string } }>(
    '/api/conversations/:id',
    { preHandler: auth },
    async (req) => {
      const conv = await own(deps, req.auth!.userId, req.params.id);
      const rows = await deps.db
        .select({ role: messages.role, content: messages.content, created_at: messages.createdAt })
        .from(messages)
        .where(
          and(eq(messages.conversationId, conv.id), inArray(messages.role, ['user', 'assistant'])),
        )
        .orderBy(asc(messages.id));
      const state = conv.state as { constraints?: unknown };
      return {
        ok: true,
        conversation: { id: conv.id, title: conv.title, constraints: state.constraints ?? {} },
        // Reference chips for [[D0123]] tokens, so a reloaded conversation renders like the live one.
        messages: rows.map((m) => {
          const text = (m.content as { text?: string }).text ?? '';
          const ids = [...new Set(tokenIds(text))].filter(
            (id) => deps.catalogue.dishes.has(id) || deps.catalogue.restaurants.has(id),
          );
          return m.role === 'assistant' ? { ...m, refs: ids.map((id) => refData(deps, id)) } : m;
        }),
      };
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/conversations/:id',
    { preHandler: auth },
    async (req) => {
      const conv = await own(deps, req.auth!.userId, req.params.id);
      await deps.db.delete(conversations).where(eq(conversations.id, conv.id));
      return { ok: true };
    },
  );
}

async function own(deps: AppDeps, userId: string, id: string) {
  const notFound = new AppError('CONVERSATION_NOT_FOUND', 'No such conversation.', 404);
  if (!UUID.safeParse(id).success) throw notFound;
  const [conv] = await deps.db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!conv) throw notFound;
  return conv;
}
