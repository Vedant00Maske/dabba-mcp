// Conversation state, history and the one-turn-at-a-time lease (PLAN.md 12.4, 12.7, 12.11).
// History and state live in Postgres, so a client can't forge assistant turns or a "preview shown" state.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ModelMessage } from 'ai';
import { conversations, messages } from '@twiggy/db';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import type { Constraints } from './constraints.js';

export type PendingConfirmation = {
  token_enc: string; // AES-256-GCM; the LLM never sees the raw cnf_ token
  total: number;
  cart_version: number;
  requires_extra: boolean;
  extra_asked_turn: number | null; // when we asked again about a high total
  created_turn: number;
  expires_at: string;
};

export type ConversationState = {
  turn: number;
  seen_ids: string[];
  constraints: Constraints;
  pending_confirmation: PendingConfirmation | null;
};

const LEASE_MS = 90_000;
const HISTORY = 12;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new AppError('CONVERSATION_NOT_FOUND', 'No such conversation.', 404);

/** Creates the conversation if needed, then takes the turn lease. Throws TURN_IN_PROGRESS if held. */
export async function beginTurn(
  deps: AppDeps,
  userId: string,
  conversationId: string | undefined,
): Promise<{ id: string; state: ConversationState }> {
  const now = deps.now();
  const until = new Date(now.getTime() + LEASE_MS);
  if (conversationId === undefined) {
    const [row] = await deps.db
      .insert(conversations)
      .values({ userId, state: emptyState(), turnLockUntil: until, createdAt: now, updatedAt: now })
      .returning({ id: conversations.id, state: conversations.state });
    return { id: row!.id, state: row!.state as ConversationState };
  }
  if (!UUID.test(conversationId)) throw notFound();
  const { rows } = await deps.db.execute<{ id: string; state: ConversationState }>(sql`
    UPDATE conversations SET turn_lock_until = ${until.toISOString()}
    WHERE id = ${conversationId} AND user_id = ${userId}
      AND (turn_lock_until IS NULL OR turn_lock_until < ${now.toISOString()})
    RETURNING id, state`);
  if (rows[0]) return { id: rows[0].id, state: { ...emptyState(), ...rows[0].state } };
  const [exists] = await deps.db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId)));
  if (!exists) throw notFound();
  throw new AppError(
    'TURN_IN_PROGRESS',
    'Genie is still answering your last message.',
    409,
    {},
    true,
  );
}

export async function endTurn(deps: AppDeps, id: string, state: ConversationState, title?: string) {
  await deps.db
    .update(conversations)
    .set({ state, turnLockUntil: null, updatedAt: deps.now(), ...(title ? { title } : {}) })
    .where(eq(conversations.id, id));
}

/** Releases the lease without saving state (the turn failed before changing anything durable). */
export async function abortTurn(deps: AppDeps, id: string) {
  await deps.db.update(conversations).set({ turnLockUntil: null }).where(eq(conversations.id, id));
}

export function emptyState(): ConversationState {
  return { turn: 0, seen_ids: [], constraints: {}, pending_confirmation: null };
}

export type StoredMessage = {
  role: 'user' | 'assistant' | 'tool' | 'system_event';
  content: unknown;
  model?: string;
  servedBy?: string;
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
};

export async function saveMessages(deps: AppDeps, conversationId: string, rows: StoredMessage[]) {
  if (!rows.length) return;
  await deps.db
    .insert(messages)
    .values(rows.map((m) => ({ conversationId, ...m, createdAt: deps.now() })));
}

/** The last 12 user/assistant texts. Tool results are not replayed: the context block carries state. */
export async function loadHistory(deps: AppDeps, conversationId: string): Promise<ModelMessage[]> {
  const rows = await deps.db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        inArray(messages.role, ['user', 'assistant']),
      ),
    )
    .orderBy(desc(messages.id))
    .limit(HISTORY);
  return rows.reverse().map((r) => ({
    role: r.role as 'user' | 'assistant',
    content: (r.content as { text: string }).text,
  }));
}
