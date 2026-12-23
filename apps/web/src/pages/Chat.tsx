// Chat (PLAN.md 16.1): conversation centre, tool trace (collapsible), live cart (right; bottom sheet on mobile).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { basket } from '@lucasmarkes/hairline';
import { Figure } from '../components/Figure';
import {
  ArrowRight,
  CircleCheck,
  Mic,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  ShoppingBag,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api, ApiError, inr, postStream } from '../lib/api';
import { useLiveEvents } from '../lib/events';
import { canListen, canSpeak, speak, stopSpeaking, useSpeechInput } from '../lib/voice';
import type { Cart, Order, OrderStatus, Preview, Ref, ToolRow, Warning } from '../lib/types';
import { label } from './Orders';
import { CartPanel } from '../components/CartPanel';
import { PreviewCard } from '../components/PreviewCard';
import { RichText } from '../components/RichText';
import { ToolTrace } from '../components/ToolTrace';
import { WarningModal } from '../components/WarningModal';
import { btnPrimary, btnQuiet } from '../lib/ui';

const icon = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
const iconBtn =
  'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-50';

type Constraints = {
  max_total?: number;
  quantity?: number;
  max_eta_minutes?: number;
  allergens?: string[];
  diet?: string;
  spice?: string;
};
type ChatInput =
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
type Msg = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  refs: Record<string, Ref>;
  preview?: Preview;
  previewDone?: string;
  order?: Order;
  clarify?: { question: string; options: string[] };
  error?: string;
  streaming?: boolean;
};
type Conversation = { id: string; title: string | null; updated_at: string };
type Suggestion = { label: string; message: string };

const SUGGESTIONS = [
  'Something spicy and veg under ₹300',
  'Masala dosa in 30 minutes',
  'Kuch halka sa lunch ke liye',
  'Order my last order again',
];

function chipLabel(k: string, v: unknown): string {
  if (k === 'max_total') return `≤ ${inr(Number(v))}`;
  if (k === 'max_eta_minutes') return `≤ ${String(v)} min`;
  if (k === 'quantity') return `× ${String(v)}`;
  if (k === 'allergens') return `no ${(v as string[]).join(', ').replaceAll('_', ' ')}`;
  return String(v);
}

let nextId = 1;

export function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [convId, setConvId] = useState<string | undefined>();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [constraints, setConstraints] = useState<Constraints>({});
  const [traces, setTraces] = useState<ToolRow[][]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [warning, setWarning] = useState<(Warning & { via: 'chat' | 'rest' }) | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [showTrace, setShowTrace] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [placed, setPlaced] = useState<Order | null>(null);
  const [greet, setGreet] = useState<Suggestion[]>([]);
  const [lang, setLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [speakOn, setSpeakOn] = useState(false);
  const spoken = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const refsSeen = useRef<Record<string, Ref>>({});

  const loadCart = useCallback(() => {
    api<{ cart: Cart }>('/api/cart')
      .then((r) => setCart(r.cart))
      .catch(() => undefined);
  }, []);
  const loadConvs = useCallback(() => {
    api<{ conversations: Conversation[] }>('/api/conversations')
      .then((r) => setConvs(r.conversations))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    loadCart();
    loadConvs();
    api<{ suggestions: Suggestion[] }>('/api/context')
      .then((r) => setGreet(r.suggestions))
      .catch(() => undefined);
  }, [loadCart, loadConvs]);
  useEffect(() => {
    void bottom.current?.scrollIntoView({ behavior: 'smooth' });
    // Read finished replies aloud when the speaker is on (16.4).
    const last = msgs.at(-1);
    if (speakOn && last?.role === 'assistant' && !last.streaming && last.id !== spoken.current) {
      spoken.current = last.id;
      const names = Object.fromEntries(Object.values(last.refs).map((r) => [r.id, r.name]));
      speak(last.error ?? last.text, names, lang);
    }
  }, [msgs, speakOn, lang]);
  useLiveEvents((e) => {
    if (e.event === 'cart.updated' && e.data.version !== cart?.version) loadCart();
    if (e.event === 'order.status') {
      // Live tracking in the chat (G3): move the matching order card to its new status.
      const move = (o: Order): Order =>
        o.order_id === e.data.order_id ? { ...o, status: e.data.to as OrderStatus } : o;
      setMsgs((ms) => ms.map((m) => (m.order ? { ...m, order: move(m.order) } : m)));
      setPlaced((o) => o && move(o));
    }
  });

  const patchLast = (fn: (m: Msg) => Msg) =>
    setMsgs((ms) => ms.map((m, i) => (i === ms.length - 1 ? fn(m) : m)));

  const send = async (input: ChatInput, shown: string) => {
    if (busy) return;
    setBusy(true);
    setPlaced(null);
    setMsgs((ms) => [
      ...ms.map((m) =>
        m.preview && !m.previewDone
          ? {
              ...m,
              previewDone:
                input.type === 'action' && input.action === 'cancel_preview' ? 'Changed' : ' ',
            }
          : m,
      ),
      ...(shown ? [{ id: nextId++, role: 'user' as const, text: shown, refs: {} }] : []),
      { id: nextId++, role: 'assistant', text: '', refs: {}, streaming: true },
    ]);
    setTraces((t) => [...t, []]);
    const tool = (fn: (rows: ToolRow[]) => ToolRow[]) =>
      setTraces((t) => [...t.slice(0, -1), fn(t.at(-1) ?? [])]);
    try {
      await postStream(
        '/api/chat',
        { ...(convId ? { conversation_id: convId } : {}), input },
        (event, d) => {
          switch (event) {
            case 'conversation':
              setConvId(String(d.conversation_id));
              break;
            case 'message.delta':
              patchLast((m) => ({ ...m, text: m.text + String(d.text) }));
              break;
            case 'message.ref': {
              const r = d as unknown as Ref;
              refsSeen.current[r.id] = r;
              patchLast((m) => ({
                ...m,
                text: m.text + `[[${r.id}]]`,
                refs: { ...m.refs, [r.id]: r },
              }));
              break;
            }
            case 'message.correction': {
              const refs = Object.fromEntries((d.refs as Ref[]).map((r) => [r.id, r]));
              Object.assign(refsSeen.current, refs);
              patchLast((m) => ({ ...m, text: String(d.text), refs }));
              break;
            }
            case 'constraints.updated':
              setConstraints(d.constraints as Constraints);
              break;
            case 'tool.start':
              tool((rows) => [...rows, d as unknown as ToolRow]);
              break;
            case 'tool.end':
              tool((rows) =>
                rows.map((r) => (r.id === d.id ? { ...r, ...(d as unknown as ToolRow) } : r)),
              );
              break;
            case 'cart.updated':
              setCart(d.cart as Cart);
              break;
            case 'preview.ready':
              patchLast((m) => ({ ...m, preview: d.preview as Preview }));
              break;
            case 'warning.required':
              setWarning({ ...(d as unknown as Warning), via: 'chat' });
              break;
            case 'clarify':
              patchLast((m) => ({ ...m, clarify: d as Msg['clarify'] }));
              break;
            case 'order.placed':
              patchLast((m) => ({ ...m, order: d.order as Order }));
              loadCart();
              break;
            case 'error':
              patchLast((m) => ({ ...m, error: String(d.message) }));
              break;
          }
        },
      );
    } catch (e) {
      patchLast((m) => ({ ...m, error: (e as ApiError).message }));
    } finally {
      patchLast((m) => ({ ...m, streaming: false }));
      setBusy(false);
      loadConvs();
    }
  };

  const mic = useSpeechInput(lang, (t) => void send({ type: 'text', text: t }, t));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    void send({ type: 'text', text: t }, t);
  };

  const openConversation = async (id: string) => {
    if (!id) return newChat();
    const r = await api<{
      conversation: { id: string; constraints: Constraints };
      messages: Array<{
        role: 'user' | 'assistant';
        content: { text?: string; action?: string };
        refs?: Ref[];
      }>;
    }>(`/api/conversations/${id}`);
    setConvId(id);
    setConstraints(r.conversation.constraints);
    setTraces([]);
    setMsgs(
      r.messages
        .filter((m) => m.content.text)
        .map((m) => {
          const refs = Object.fromEntries((m.refs ?? []).map((x) => [x.id, x]));
          Object.assign(refsSeen.current, refs);
          return { id: nextId++, role: m.role, text: m.content.text!, refs };
        }),
    );
  };
  const newChat = () => {
    setConvId(undefined);
    setMsgs([]);
    setConstraints({});
    setTraces([]);
  };

  const addDish = async (dishId: string) => {
    try {
      const r = await api<{
        ok: boolean;
        cart?: Cart;
        status?: string;
        ack_id?: string;
        dish_id: string;
        warnings?: Warning['warnings'];
      }>('/api/cart/items', {
        body: { dish_id: dishId, quantity: 1 },
      });
      if (r.status === 'needs_acknowledgement')
        setWarning({ ack_id: r.ack_id!, dish_id: r.dish_id, warnings: r.warnings!, via: 'rest' });
      else if (r.cart) setCart(r.cart);
    } catch (e) {
      alert((e as ApiError).message);
    }
  };
  const resolveWarning = async (decision: 'add' | 'decline') => {
    const w = warning!;
    setWarning(null);
    if (w.via === 'rest') {
      // Added from a chip: acknowledge over REST.
      const r = await api<{ cart?: Cart }>('/api/cart/acknowledge', {
        body: { ack_id: w.ack_id, decision },
      }).catch(() => null);
      if (r?.cart) setCart(r.cart);
    } else {
      // Raised inside a Genie turn: resolve through chat so the conversation records it.
      void send({ type: 'action', action: 'warning_resolved', ref: w.ack_id, value: decision }, '');
    }
  };

  const dishName = (id: string) => {
    const r = refsSeen.current[id];
    return r?.kind === 'dish' ? r.name : (cart?.items.find((i) => i.dish_id === id)?.name ?? id);
  };
  const chips = Object.entries(constraints).filter(
    ([, v]) => v !== undefined && !(Array.isArray(v) && !v.length),
  );

  return (
    <div className="flex h-full">
      {/* conversation */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4 text-sm">
          <select
            className="h-8 max-w-xs truncate rounded-lg border border-line-strong bg-deep px-2 text-sm text-fg focus:border-accent focus:outline-none"
            value={convId ?? ''}
            onChange={(e) => void openConversation(e.target.value)}
          >
            <option value="">New conversation</option>
            {convs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title ?? 'Untitled'}
              </option>
            ))}
          </select>
          <button onClick={newChat} className={btnQuiet}>
            <Plus {...icon} />
            New
          </button>
          <button
            onClick={() => setShowTrace(!showTrace)}
            className={`${btnQuiet} ml-auto max-lg:hidden`}
          >
            {showTrace ? <PanelRightClose {...icon} /> : <PanelRightOpen {...icon} />}
            {showTrace ? 'Hide' : 'Show'} tool trace
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <div className="mx-auto max-w-2xl space-y-4">
            {!msgs.length && (
              <div className="flex flex-col items-center pt-8 text-center">
                <Figure mount={basket} className="w-44" label="A wire basket" />
                <h2 className="mt-4 font-display text-3xl">What are you in the mood for?</h2>
                <p className="mt-2 text-sm text-fg-2">
                  Genie checks your diet and allergies on every dish.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {[...greet, ...SUGGESTIONS.map((s) => ({ label: s, message: s }))]
                    .slice(0, 5)
                    .map((s) => (
                      <button
                        key={s.label}
                        onClick={() => void send({ type: 'text', text: s.message }, s.message)}
                        className="h-9 rounded-lg border border-line-strong bg-surface px-3 text-sm text-fg-2 transition-colors hover:border-fg-2/40 hover:text-fg"
                      >
                        {s.label}
                      </button>
                    ))}
                </div>
              </div>
            )}
            {msgs.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-fg">
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="max-w-[90%]">
                  <div className="rounded-2xl rounded-bl-md border border-line bg-surface px-4 py-3">
                    {m.text ? (
                      <RichText text={m.text} refs={m.refs} onAdd={(id) => void addDish(id)} />
                    ) : m.streaming ? (
                      <span className="animate-pulse text-muted">Genie is thinking…</span>
                    ) : null}
                    {m.error && <p className="mt-1 text-sm text-bad">{m.error}</p>}
                  </div>
                  {m.preview && (
                    <PreviewCard
                      p={m.preview}
                      busy={busy}
                      done={m.order ? undefined : m.previewDone?.trim() || undefined}
                      onConfirm={
                        m.previewDone || m.order
                          ? undefined
                          : () => void send({ type: 'action', action: 'confirm_order' }, 'Confirm')
                      }
                      onChange={
                        m.previewDone || m.order
                          ? undefined
                          : () => void send({ type: 'action', action: 'cancel_preview' }, 'Change')
                      }
                    />
                  )}
                  {m.order && <OrderPlaced o={m.order} />}
                  {m.clarify && !m.streaming && m === msgs.at(-1) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {m.clarify.options.map((o) => (
                        <button
                          key={o}
                          onClick={() =>
                            void send({ type: 'action', action: 'quick_reply', value: o }, o)
                          }
                          className="h-8 rounded-lg border border-accent/50 px-3 text-sm text-accent transition-colors hover:bg-accent/10"
                        >
                          {o}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
            {placed && <OrderPlaced o={placed} />}
            <div ref={bottom} />
          </div>
        </div>

        <form onSubmit={submit} className="border-t border-line px-4 py-3">
          <div className="mx-auto max-w-2xl">
            {chips.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {chips.map(([k, v]) => (
                  <span
                    key={k}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface pl-2 pr-1 text-xs text-fg-2"
                  >
                    {chipLabel(k, v)}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void send({ type: 'action', action: 'remove_constraint', ref: k }, '')
                      }
                      className="rounded p-0.5 text-muted transition-colors hover:text-fg"
                      aria-label={`Remove ${k}`}
                    >
                      <X size={12} strokeWidth={1.5} aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                className="h-11 min-w-0 flex-1 rounded-lg border border-line-strong bg-deep px-4 text-fg placeholder:text-muted transition-colors focus:border-accent focus:outline-none"
                placeholder="Ask Genie… e.g. “paneer under 300, no nuts”"
                value={text}
                maxLength={2000}
                onChange={(e) => setText(e.target.value)}
              />
              {canListen && (
                <>
                  <button
                    type="button"
                    onClick={() => setLang(lang === 'en-IN' ? 'hi-IN' : 'en-IN')}
                    className={`${iconBtn} border-line-strong text-xs text-fg-2 hover:text-fg`}
                    title="Speech recognition language"
                  >
                    {lang === 'en-IN' ? 'EN' : 'हि'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={mic.listening ? mic.stop : mic.start}
                    className={`${iconBtn} ${mic.listening ? 'animate-pulse border-bad/60 bg-bad/10 text-bad' : 'border-line-strong text-fg-2 hover:text-fg'}`}
                    aria-label={mic.listening ? 'Stop listening' : 'Speak'}
                    title="Speak (your browser's speech service turns audio into text)"
                  >
                    <Mic {...icon} />
                  </button>
                </>
              )}
              {canSpeak && (
                <button
                  type="button"
                  onClick={() => {
                    if (speakOn) stopSpeaking();
                    spoken.current = msgs.at(-1)?.id ?? 0; // don't read out the old reply
                    setSpeakOn(!speakOn);
                  }}
                  className={`${iconBtn} ${speakOn ? 'border-accent/60 bg-accent/10 text-accent' : 'border-line-strong text-fg-2 hover:text-fg'}`}
                  aria-label={speakOn ? 'Stop reading replies aloud' : 'Read replies aloud'}
                  aria-pressed={speakOn}
                >
                  {speakOn ? <Volume2 {...icon} /> : <VolumeX {...icon} />}
                </button>
              )}
              <button disabled={busy || !text.trim()} className={`${btnPrimary} h-11 px-5`}>
                Send
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* tool trace */}
      {showTrace && (
        <aside className="hidden w-72 shrink-0 overflow-y-auto border-l border-line bg-deep p-4 lg:block">
          <h3 className="mb-3 text-sm text-fg-2">Tool trace</h3>
          <ToolTrace turns={traces} />
        </aside>
      )}

      {/* cart: right panel on desktop, bottom sheet on mobile */}
      <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-line bg-surface p-4 md:block">
        <h3 className="mb-3 text-sm text-fg-2">Your cart</h3>
        <CartPanel cart={cart} onCart={setCart} onPlaced={setPlaced} />
      </aside>
      <button
        onClick={() => setSheet(true)}
        className={`${btnPrimary} fixed bottom-20 right-4 tabular-nums shadow-lg shadow-black/40 md:hidden`}
      >
        <ShoppingBag {...icon} />
        {cart?.item_count ?? 0} · {inr(cart?.total ?? 0)}
      </button>
      <AnimatePresence>
        {sheet && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-x-0 bottom-0 z-40 max-h-[75%] overflow-y-auto rounded-t-2xl border-t border-line-strong bg-surface p-4 shadow-2xl shadow-black/60 md:hidden"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-medium">Your cart</h3>
              <button onClick={() => setSheet(false)} className={btnQuiet}>
                <X {...icon} />
                Close
              </button>
            </div>
            <CartPanel cart={cart} onCart={setCart} onPlaced={setPlaced} />
          </motion.div>
        )}
      </AnimatePresence>

      {warning && (
        <WarningModal
          w={warning}
          dishName={dishName(warning.dish_id)}
          onResolve={(d) => void resolveWarning(d)}
        />
      )}
    </div>
  );
}

function OrderPlaced({ o }: { o: Order }) {
  return (
    <motion.div
      initial={{ scale: 0.97, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className="my-2 rounded-[14px] border border-ok/30 bg-ok/10 p-4 text-sm"
    >
      <div className="flex items-center gap-2 font-medium text-ok">
        <CircleCheck {...icon} />
        Order placed · <span className="tabular-nums">{inr(o.total)}</span>
      </div>
      <div className="mt-0.5 text-fg-2">
        {o.restaurant.name}
        {o.eta_minutes && o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
          ? ` · arriving in about ${o.eta_minutes} min`
          : ''}
      </div>
      <div className="mt-1 text-fg" aria-live="polite">
        Status: <span className="font-medium">{label(o.status)}</span>
      </div>
      <Link
        to={`/orders/${o.order_id}`}
        className="mt-2 inline-flex items-center gap-1 font-medium text-ok transition-colors hover:text-fg"
      >
        Track it live <ArrowRight {...icon} />
      </Link>
    </motion.div>
  );
}
