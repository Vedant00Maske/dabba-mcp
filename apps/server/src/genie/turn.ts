// One Genie turn (PLAN.md 12.1): router → fast path, or an LLM loop through the executor; then the
// grounding check. The tool loop is ours (one SDK step at a time) so every call passes the executor.
import { generateText, streamText, type LanguageModel, type ModelMessage } from 'ai';
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { viewCart, resolveWarningAck } from '../modules/cart/cart.js';
import { dishNutrition } from '../modules/catalogue/nutrition.js';
import { writeAudit } from '../modules/audit/audit.js';
import { loadProfile } from '../modules/profile/service.js';
import { usualOrder } from '../modules/orders/usual.js';
import { sql } from 'drizzle-orm';
import { compactForLlm, genieTools } from './llm-view.js';
import { parseConstraints, describeConstraints, type ConstraintKey } from './constraints.js';
import { buildContext } from './context.js';
import { Executor, type Emit } from './executor.js';
import { checkGrounding, collectFacts, type Violation } from './grounding.js';
import { classifyConfirmation, replyLanguage, type ConfirmationKind } from './lexicon.js';
import { models } from './models.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { RefStream, tokenIds } from './refs.js';
import { beginTurn, endTurn, loadHistory, saveMessages, type StoredMessage } from './state.js';

export type ChatInput =
  | { type: 'text'; text: string }
  | {
      type: 'action';
      action:
        | 'confirm_order'
        | 'cancel_preview'
        | 'warning_resolved'
        | 'quick_reply'
        | 'remove_constraint';
      ref?: string;
      value?: string;
    };

const downUntil = new WeakMap<object, number>();

/** Takes the turn lease (TURN_IN_PROGRESS if held), so callers can answer 409 before streaming. */
export const startTurn = beginTurn;

export async function runTurn(
  deps: AppDeps,
  userId: string,
  turn: Awaited<ReturnType<typeof beginTurn>>,
  input: ChatInput,
  emit: Emit,
): Promise<void> {
  const started = Date.now();
  const { id, state } = turn;
  emit('conversation', { conversation_id: id });
  state.turn += 1;
  const saved: StoredMessage[] = [];
  let title: string | undefined;
  const reply = (text: string, extra: Record<string, unknown> = {}) => {
    emit('message.delta', { text });
    saved.push({ role: 'assistant', content: { text, ...extra } });
  };

  try {
    if (state.pending_confirmation && new Date(state.pending_confirmation.expires_at) <= deps.now())
      state.pending_confirmation = null;

    // Actions that need no LLM.
    if (input.type === 'action' && input.action === 'remove_constraint') {
      delete state.constraints[input.ref as ConstraintKey];
      emit('constraints.updated', {
        constraints: state.constraints,
        summary: describeConstraints(state.constraints),
      });
      saved.push({
        role: 'system_event',
        content: { action: 'remove_constraint', ref: input.ref },
      });
      return reply("Okay, I've removed that limit.");
    }
    if (input.type === 'action' && input.action === 'warning_resolved') {
      const decision = input.value === 'add' ? 'add' : 'decline';
      const res = await resolveWarningAck(deps, userId, String(input.ref), decision);
      saved.push({ role: 'system_event', content: { action: 'warning_resolved', decision } });
      if (res.ok && decision === 'add') {
        state.pending_confirmation = null;
        emit('cart.updated', { cart: res.cart });
        return reply('Added to your cart, with the warning noted.');
      }
      return reply("Okay, I didn't add it.");
    }

    const userText =
      input.type === 'text'
        ? input.text
        : input.action === 'confirm_order'
          ? 'yes'
          : input.action === 'cancel_preview'
            ? 'no'
            : String(input.value ?? '');
    const kind: ConfirmationKind =
      input.type === 'action' && input.action === 'confirm_order'
        ? 'affirmative'
        : input.type === 'action' && input.action === 'cancel_preview'
          ? 'negative'
          : classifyConfirmation(userText);
    saved.push({
      role: 'user',
      content: { text: userText, ...(input.type === 'action' ? { action: input.action } : {}) },
    });
    if (state.turn === 1) title = userText.slice(0, 60);

    const { next, changed } = parseConstraints(userText, state.constraints);
    if (changed.length) {
      state.constraints = next;
      emit('constraints.updated', { constraints: next, summary: describeConstraints(next) });
    }

    const exec = new Executor(deps, userId, state, kind, emit);
    exec.remember(userText); // ids the user typed are theirs, not invented by the model

    // Fast path (12.4): a pure yes / no to a pending preview needs no LLM.
    const pending = state.pending_confirmation;
    if (pending && pending.created_turn < state.turn && kind !== 'other') {
      if (kind === 'negative') {
        state.pending_confirmation = null;
        return reply('Okay, not placed. Want to change anything?');
      }
      if (pending.requires_extra && pending.extra_asked_turn === null) {
        pending.extra_asked_turn = state.turn;
        const profile = await loadProfile(deps.db, userId);
        const why =
          pending.total > deps.config.HIGH_VALUE_THRESHOLD_INR
            ? `above ₹${deps.config.HIGH_VALUE_THRESHOLD_INR}`
            : `over your budget of ₹${profile.defaultBudget}`;
        return reply(
          `Just to double-check: the total is ₹${pending.total}, which is ${why}. Shall I place it?`,
        );
      }
      const res = await exec.placeOrder();
      if (res.ok) {
        const o = res.order as {
          total: number;
          eta_minutes?: number;
          restaurant?: { name: string };
        };
        return reply(`Done! Your order is placed: ₹${o.total}. You can track it live here.`);
      }
      return reply(`I couldn't place it: ${(res.error as unknown as { message: string }).message}`);
    }
    if (input.type === 'action' && input.action === 'confirm_order')
      return reply("There's no order waiting for confirmation right now.");

    await llmTurn(deps, userId, id, exec, userText, emit, saved);
  } catch (e) {
    // Expected errors become an error event; unexpected ones too, then propagate for logging.
    if (e instanceof AppError) emit('error', { code: e.code, message: e.message });
    else {
      emit('error', { code: 'INTERNAL_ERROR', message: 'Something went wrong.' });
      throw e;
    }
  } finally {
    await saveMessages(deps, id, saved);
    await endTurn(deps, id, state, title);
    emit('done', { conversation_id: id, latency_ms: Date.now() - started });
  }
}

async function llmTurn(
  deps: AppDeps,
  userId: string,
  conversationId: string,
  exec: Executor,
  userText: string,
  emit: Emit,
  saved: StoredMessage[],
) {
  const st = exec.state;
  const profile = await loadProfile(deps.db, userId);
  const cart = (await viewCart(deps, userId)).cart;
  exec.remember(cart);
  collectFacts(cart, exec.money, exec.minutes);
  const { rows: orderRows } = await deps.db.execute<{ status: string }>(
    sql`SELECT status FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC LIMIT 1`,
  );
  const usual = profile.memoryEnabled ? await usualOrder(deps.db, userId, deps.now()) : null;
  if (usual) {
    exec.remember(usual); // its dish and restaurant ids may be named in the reply
    exec.hasUsual = true;
  }
  const context = buildContext({
    profile,
    highValue: deps.config.HIGH_VALUE_THRESHOLD_INR,
    cart,
    constraints: st.constraints,
    pending: st.pending_confirmation,
    latestOrderStatus: orderRows[0]?.status ?? null,
    usual,
    language: replyLanguage(userText),
    now: deps.now(),
    weather: deps.context?.peek(profile.city, deps.now()).weather, // cached only; never waits
  });
  const messages: ModelMessage[] = [
    ...(await loadHistory(deps, conversationId)),
    { role: 'user', content: `${context}\n\nUser: ${userText}` },
  ];

  const p = st.pending_confirmation;
  const toolset = genieTools({
    confirmablePreview: !!p && p.created_turn < st.turn,
    hasOrders: orderRows.length > 0,
  });

  const m = models(deps);
  // A primary that just failed is skipped for a minute, so each turn doesn't pay its timeout again.
  let current =
    (downUntil.get(m.primary.model as object) ?? 0) > Date.now() ? m.fallback : m.primary;
  let switched = false;
  let providerFailed = false;
  let text = '';
  let tokensIn = 0;
  let tokensOut = 0;
  const unseen: string[] = [];
  const refs = new RefStream();
  const pushPieces = (pieces: ReturnType<RefStream['push']>) => {
    for (const p of pieces) {
      if (p.type === 'text') emit('message.delta', { text: p.text });
      else if (exec.seen(p.id)) emit('message.ref', refData(deps, p.id));
      else unseen.push(p.id);
    }
  };

  for (let step = 0; step < deps.config.LLM_MAX_STEPS; step++) {
    const calls: Array<{ toolCallId: string; toolName: string; input: unknown }> = [];
    let stepText = '';
    try {
      const r = streamText({
        model: current.model,
        instructions: SYSTEM_PROMPT,
        messages,
        tools: toolset,
        temperature: deps.config.LLM_TEMPERATURE,
        maxOutputTokens: 600,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(deps.config.LLM_TIMEOUT_MS),
      });
      for await (const part of r.fullStream) {
        if (part.type === 'text-delta') {
          stepText += part.text;
          pushPieces(refs.push(part.text));
        } else if (part.type === 'tool-call') {
          calls.push({ toolCallId: part.toolCallId, toolName: part.toolName, input: part.input });
        } else if (part.type === 'error') {
          throw part.error;
        }
      }
      const usage = await r.totalUsage;
      tokensIn += usage.inputTokens ?? 0;
      tokensOut += usage.outputTokens ?? 0;
      messages.push(...(await r.responseMessages));
    } catch {
      // Fallback (12.1): a provider error / timeout before this step showed anything → the other model.
      if (current === m.primary) downUntil.set(m.primary.model as object, Date.now() + 60_000);
      if (!switched && !stepText) {
        switched = true;
        current = current === m.primary ? m.fallback : m.primary;
        step--;
        continue;
      }
      providerFailed = true;
      text += stepText;
      break;
    }
    text += stepText;
    if (!calls.length) break;
    for (const c of calls) {
      const result = await exec.call(c.toolName, c.input);
      saved.push({
        role: 'tool',
        content: {
          name: c.toolName,
          code: (result.error as { code?: string } | undefined)?.code ?? 'ok',
        },
      });
      messages.push({
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: c.toolCallId,
            toolName: c.toolName,
            output: { type: 'json', value: compactForLlm(c.toolName, result) as never },
          },
        ],
      });
    }
    // Two malformed calls: switch provider once, otherwise stop (12.1, layer 1).
    if (exec.malformed >= 2) {
      if (switched) break;
      switched = true;
      current = m.fallback;
      exec.malformed = 0;
    }
  }
  pushPieces(refs.flush());

  if (providerFailed && !text.trim()) {
    // Both providers failed: say so honestly, or summarise from tool data if tools already ran.
    const nothingHappened =
      !exec.cartChanged && !exec.lastPreview && !exec.orderPlaced && !exec.lastSearchDishIds.length;
    const msg = nothingHappened
      ? 'Genie is busy right now. Please try again in a moment.'
      : template(exec);
    if (nothingHappened) emit('error', { code: 'LLM_UNAVAILABLE', message: msg, retryable: true });
    else
      emit('message.correction', {
        text: msg,
        reasons: ['provider_unavailable'],
        refs: tokenIds(msg).map((i) => refData(deps, i)),
      });
    saved.push({ role: 'assistant', content: { text: msg, corrected: true }, model: current.name });
    return;
  }

  // Grounding check (layer 6) on the whole reply.
  const violations: Violation[] = [
    ...unseen.map((id) => ({ type: 'unseen_id', detail: id })),
    ...checkGrounding(text, groundingFacts(deps, exec, profile.defaultBudget, userText)),
  ];
  let finalText = text.trim();
  let corrected = false;
  if (violations.length || !finalText) {
    corrected = true;
    finalText = await correct(
      deps,
      current,
      messages,
      text,
      violations,
      exec,
      profile.defaultBudget,
      userText,
    );
    emit('message.correction', {
      text: finalText,
      reasons: violations.map((v) => v.type),
      refs: tokenIds(finalText)
        .filter((i) => exec.seen(i))
        .map((i) => refData(deps, i)),
    });
    if (violations.length)
      await writeAudit(deps.db, {
        userId,
        source: 'genie',
        action: 'reply',
        outcome: 'blocked',
        code: 'UNGROUNDED_CLAIM',
        details: { types: [...new Set(violations.map((v) => v.type))] },
      });
  }
  saved.push({
    role: 'assistant',
    content: { text: finalText, ...(corrected ? { corrected: true } : {}) },
    model: current.name,
    servedBy: current.name.split(':')[0],
    tokensIn,
    tokensOut,
  });
  emit('usage', {
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    model: current.name,
    served_by: current.name.split(':')[0],
  });
}

function groundingFacts(deps: AppDeps, exec: Executor, budget: number, userText: string) {
  const money = new Set(exec.money);
  const minutes = new Set(exec.minutes);
  money.add(deps.config.HIGH_VALUE_THRESHOLD_INR).add(budget);
  const c = exec.state.constraints;
  if (c.max_total) money.add(c.max_total);
  if (c.max_eta_minutes) minutes.add(c.max_eta_minutes);
  if (exec.state.pending_confirmation) money.add(exec.state.pending_confirmation.total);
  for (const n of userText.replace(/(\d),(\d{3})/g, '$1$2').match(/\d+/g) ?? []) {
    money.add(Number(n));
    minutes.add(Number(n));
  }
  const cat = deps.catalogue;
  const seenNames = new Set<string>();
  for (const id of exec.state.seen_ids) {
    const name = id.startsWith('R') ? cat.restaurants.get(id)?.name : cat.dishes.get(id)?.name;
    if (name) seenNames.add(name.toLowerCase());
  }
  return {
    money,
    minutes,
    nutrition: new Set(exec.nutrition),
    seenNames,
    restaurantNames: new Set([...cat.restaurants.values()].map((r) => r.name.toLowerCase())),
    cartChanged: exec.cartChanged,
    orderPlaced: exec.orderPlaced,
    orderCancelled: exec.orderCancelled,
    statuses: exec.statuses,
    hasUsual: exec.hasUsual,
    userText: userText.toLowerCase(),
  };
}

/** One non-streaming retry with the problems listed; else a template built from tool data. */
async function correct(
  deps: AppDeps,
  served: { model: LanguageModel; name: string },
  messages: ModelMessage[],
  text: string,
  violations: Violation[],
  exec: Executor,
  budget: number,
  userText: string,
): Promise<string> {
  if (text.trim()) {
    try {
      const r = await generateText({
        model: served.model,
        instructions: SYSTEM_PROMPT,
        messages: [
          ...messages,
          {
            role: 'user',
            content: `[server note] Your last reply had problems: ${violations.map((v) => `${v.type}: ${v.detail}`).join('; ')}. Rewrite the reply using only facts from the tool results, with dishes as [[Dxxxx]] tokens and no prices or times. Reply with the text only.`,
          },
        ],
        temperature: 0,
        maxOutputTokens: 400,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(deps.config.LLM_TIMEOUT_MS),
      });
      const retry = r.text.trim();
      const facts = groundingFacts(deps, exec, budget, userText);
      const unseen = tokenIds(retry).filter((i) => !exec.seen(i));
      if (retry && !unseen.length && !checkGrounding(retry, facts).length) return retry;
    } catch {
      // fall through to the template
    }
  }
  return template(exec);
}

function template(exec: Executor): string {
  if (exec.orderPlaced) return 'Your order is placed. You can track it live.';
  if (exec.lastPreview) return "Here's your order preview. Shall I place it?";
  if (exec.cartChanged) return 'Your cart is updated. Want me to show the preview?';
  const top = exec.lastSearchDishIds.slice(0, 3);
  if (top.length)
    return `Here are some options: ${top.map((id) => `[[${id}]]`).join(', ')}. Want me to add one?`;
  return "Sorry, I couldn't put that together reliably. Could you say it another way?";
}

export function refData(deps: AppDeps, id: string) {
  const cat = deps.catalogue;
  if (id.startsWith('R')) {
    const r = cat.restaurants.get(id)!;
    return {
      token: `[[${id}]]`,
      kind: 'restaurant',
      id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
    };
  }
  const d = cat.dishes.get(id)!;
  const r = cat.restaurants.get(d.restaurantId)!;
  const fam = cat.families.get(d.familyId)!;
  const nutrition = dishNutrition(fam, d.size);
  return {
    token: `[[${id}]]`,
    kind: 'dish',
    id,
    name: d.name,
    size: d.size,
    price: d.price,
    restaurant: { id: r.id, name: r.name },
    // Enrichment for the UI chip (never sent to the model).
    ...(fam.blurb ? { about: fam.blurb } : {}),
    ...(fam.image ? { image: fam.image } : {}),
    ...(nutrition ? { nutrition } : {}),
  };
}
