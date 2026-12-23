// Genie tool executor (PLAN.md 12.4, 12.8, 12.10): every tool call the LLM makes goes through here.
// Enforced in code: seen-ID rule, constraint injection + chat-stated hard rules, the confirmation gate
// for place_order, and the confirmation id never reaching the LLM.
import type { AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { viewCart } from '../modules/cart/cart.js';
import { decryptSecret, encryptSecret } from '../modules/auth/crypto.js';
import { chatRules } from '../modules/profile/service.js';
import { errorResult, runTool, type ToolResult } from '../mcp/tools.js';
import { collectFacts } from './grounding.js';
import type { ConfirmationKind } from './lexicon.js';
import type { ConversationState } from './state.js';

export type Emit = (event: string, data: unknown) => void;

const ID = /\b(D\d{4}|R\d{3})\b/g;
const ID_ARGS = ['dish_id', 'restaurant_id', 'replace_with_dish_id', 'similar_to_dish_id'];
const CART_WRITES = new Set(['add_to_cart', 'update_cart_item', 'clear_cart', 'reorder']);
const MAX_SEEN = 500;

export class Executor {
  readonly money = new Set<number>();
  readonly minutes = new Set<number>();
  readonly nutrition = new Set<number>();
  readonly statuses = new Set<string>();
  cartChanged = false;
  orderPlaced = false;
  orderCancelled = false;
  malformed = 0;
  lastSearchDishIds: string[] = [];
  lastPreview = false;
  hasUsual = false; // the context block named a usual order this turn
  private seq = 0;

  constructor(
    private deps: AppDeps,
    private userId: string,
    readonly state: ConversationState,
    private kind: ConfirmationKind,
    private emit: Emit,
  ) {}

  seen(id: string) {
    return this.state.seen_ids.includes(id);
  }

  remember(value: unknown) {
    const ids = new Set(this.state.seen_ids);
    for (const m of JSON.stringify(value).matchAll(ID)) ids.add(m[1]!);
    this.state.seen_ids = [...ids].slice(-MAX_SEEN);
  }

  /** Runs one LLM tool call; returns what the LLM is allowed to see. */
  async call(name: string, rawArgs: unknown): Promise<ToolResult> {
    const id = `t${++this.seq}`;
    const started = Date.now();
    const args = this.inject(name, { ...((rawArgs ?? {}) as Record<string, unknown>) });
    this.emit('tool.start', { id, name, args_summary: summarise(args) });
    const result = await this.dispatch(name, args);
    if (result.error?.code === 'VALIDATION_FAILED') this.malformed++;
    this.emit('tool.end', {
      id,
      name,
      outcome: result.error
        ? 'error'
        : result.status === 'needs_acknowledgement'
          ? 'needs_acknowledgement'
          : 'ok',
      code: result.error?.code,
      summary: outcomeSummary(name, result),
      latency_ms: Date.now() - started,
    });
    return result;
  }

  private async dispatch(
    name: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult & { error?: { code: string } }> {
    if (name === 'place_order') return this.placeOrder();

    for (const k of ID_ARGS) {
      const v = args[k];
      if (typeof v === 'string' && /^(D\d{4}|R\d{3})$/.test(v) && !this.seen(v)) {
        return errorResult(
          new AppError(
            'UNSEEN_ID',
            `${v} hasn't come up in this conversation. Search first and use an id from the results.`,
            400,
          ),
        ) as ToolResult & { error: { code: string } };
      }
    }

    const result = (await this.run(name, args)) as ToolResult & { error?: { code: string } };
    this.remember(result);
    collectFacts(result, this.money, this.minutes, this.nutrition);

    if (result.ok && name === 'preview_order') return this.storePreview(result);
    if (result.status === 'needs_acknowledgement') {
      this.emit('warning.required', {
        ack_id: result.ack_id,
        dish_id: result.dish_id,
        warnings: result.warnings,
      });
    }
    if (result.ok && CART_WRITES.has(name)) {
      this.cartChanged = true;
      this.state.pending_confirmation = null; // the cart changed: any earlier preview is stale
      this.emit('cart.updated', { cart: result.cart });
    }
    if (result.ok && name === 'cancel_order') this.orderCancelled = true;
    if (result.ok && (name === 'track_order' || name === 'cancel_order')) {
      const o = result.order as { status: string; timeline?: Array<{ status: string }> };
      this.statuses.add(o.status);
      for (const t of o.timeline ?? []) this.statuses.add(t.status);
    }
    if (result.ok && name === 'search_restaurants') {
      const results = (result.results ?? []) as Array<{ dishes: Array<{ id: string }> }>;
      this.lastSearchDishIds = results.flatMap((r) => r.dishes.map((d) => d.id));
      if (result.clarify) this.emit('clarify', result.clarify);
    }
    return result;
  }

  /** Constraint ledger enforcement (layer 7): stated limits the model left out are filled in. */
  private inject(name: string, args: Record<string, unknown>) {
    const c = this.state.constraints;
    if (name === 'search_restaurants') {
      if (c.max_total !== undefined && args.max_total === undefined) args.max_total = c.max_total;
      if (c.quantity !== undefined && args.quantity === undefined) args.quantity = c.quantity;
      if (c.max_eta_minutes !== undefined && args.max_eta_minutes === undefined)
        args.max_eta_minutes = c.max_eta_minutes;
      if (
        c.spice !== undefined &&
        args.spice === undefined &&
        args.spice_max === undefined &&
        args.spice_min === undefined
      )
        args.spice = c.spice;
    }
    if (name === 'preview_order') {
      if (c.max_total !== undefined && args.max_total === undefined) args.max_total = c.max_total;
      if (c.max_eta_minutes !== undefined && args.max_eta_minutes === undefined)
        args.max_eta_minutes = c.max_eta_minutes;
    }

    return args;
  }

  private run(name: string, args: Record<string, unknown>) {
    const c = this.state.constraints;
    return chatRules.run({ diet: c.diet, allergens: c.allergens }, () =>
      runTool(this.deps, { userId: this.userId, channel: 'genie' }, name, args),
    );
  }

  private async storePreview(result: ToolResult): Promise<ToolResult> {
    const { confirmation_id, ...visible } = result as ToolResult & { confirmation_id: string };
    const cart = await viewCart(this.deps, this.userId);
    const total = visible.total as number;
    this.state.pending_confirmation = {
      token_enc: encryptSecret(confirmation_id, this.deps.config.APP_ENCRYPTION_KEY),
      total,
      cart_version: cart.cart.version,
      requires_extra: visible.requires_extra_confirmation === true,
      extra_asked_turn: null,
      created_turn: this.state.turn,
      expires_at: new Date(
        this.deps.now().getTime() + this.deps.config.CONFIRMATION_TTL_SECONDS * 1000,
      ).toISOString(),
    };
    this.lastPreview = true;
    this.emit('preview.ready', {
      preview: visible,
      requires_extra_confirmation: visible.requires_extra_confirmation,
    });
    return {
      ...visible,
      instruction:
        'The app is showing this preview. Ask the user to confirm, then stop. Do not call place_order in this turn.',
    };
  }

  /** The confirmation gate (12.4). Also used by the fast path. */
  async placeOrder(): Promise<ToolResult & { error?: { code: string } }> {
    const p = this.state.pending_confirmation;
    const gate = (message: string) =>
      errorResult(new AppError('GATE_CONFIRMATION_REQUIRED', message, 409)) as ToolResult & {
        error: { code: string };
      };
    if (!p || new Date(p.expires_at) <= this.deps.now()) {
      this.state.pending_confirmation = null;
      return gate('There is no current preview. Call preview_order and show it to the user first.');
    }
    if (p.created_turn >= this.state.turn)
      return gate('You just showed the preview. Stop and wait for the user to confirm it.');
    if (this.kind !== 'affirmative')
      return gate(`The user hasn't clearly said yes. Ask: "Shall I place it for ₹${p.total}?"`);
    const cart = await viewCart(this.deps, this.userId);
    if (cart.cart.version !== p.cart_version) {
      this.state.pending_confirmation = null;
      return gate('The cart changed after the preview. Call preview_order again and show it.');
    }
    if (
      p.requires_extra &&
      (p.extra_asked_turn === null || p.extra_asked_turn >= this.state.turn)
    ) {
      p.extra_asked_turn ??= this.state.turn;
      return gate(
        `The total ₹${p.total} is above the user's limit for one-step orders. Ask them again with this exact total.`,
      );
    }
    const result = (await this.run('place_order', {
      confirmation_id: decryptSecret(p.token_enc, this.deps.config.APP_ENCRYPTION_KEY),
      ...(p.requires_extra ? { acknowledged_total: p.total } : {}),
    })) as ToolResult & { error?: { code: string } };
    this.remember(result);
    collectFacts(result, this.money, this.minutes, this.nutrition);
    if (result.ok) {
      this.orderPlaced = true;
      this.state.pending_confirmation = null;
      this.statuses.add('PLACED');
      this.emit('order.placed', { order: result.order });
    } else if (/^CONFIRMATION_|PRICE_CHANGED/.test(result.error?.code ?? '')) {
      this.state.pending_confirmation = null;
    }
    return result;
  }
}

function summarise(args: Record<string, unknown>): string {
  return Object.entries(args)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : String(v)}`)
    .join(' · ')
    .slice(0, 160);
}

function outcomeSummary(name: string, r: ToolResult & { error?: { code: string } }): string {
  if (r.error) return r.error.code;
  if (r.status === 'needs_acknowledgement') return 'needs acknowledgement';
  if (name === 'search_restaurants') {
    const n = ((r.results ?? []) as unknown[]).length;
    const hidden = r.hidden as Record<string, number> | undefined;
    const h = hidden ? Object.values(hidden).reduce((a, b) => a + b, 0) : 0;
    return `${n} restaurants${h ? ` · ${h} hidden` : ''}`;
  }
  return 'ok';
}
