// Order history and the live tracker (PLAN.md 16.1): status steps animate from the /api/events stream.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Bike,
  Check,
  ChefHat,
  ChevronRight,
  House,
  Receipt,
  type LucideIcon,
} from 'lucide-react';
import { api, ApiError, inr } from '../lib/api';
import { useLiveEvents } from '../lib/events';
import type { Order, OrderStatus } from '../lib/types';
import { btnDanger, btnPrimary, card, linkAccent, pageTitle } from '../lib/ui';

const STEPS: Array<[OrderStatus, string, LucideIcon]> = [
  ['PLACED', 'Placed', Receipt],
  ['ACCEPTED', 'Accepted', Check],
  ['PREPARING', 'Preparing', ChefHat],
  ['OUT_FOR_DELIVERY', 'On the way', Bike],
  ['DELIVERED', 'Delivered', House],
];
export const label = (s: OrderStatus) =>
  s === 'CANCELLED' ? 'Cancelled' : STEPS.find(([k]) => k === s)![1];
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function Orders() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const load = useCallback(() => {
    api<{ orders: Order[] }>('/api/orders')
      .then((r) => setOrders(r.orders))
      .catch(() => setOrders([]));
  }, []);
  useEffect(load, [load]);
  useLiveEvents((e) => e.event === 'order.status' && load());
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <h1 className={`${pageTitle} mb-6`}>Your orders</h1>
        {orders === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : !orders.length ? (
          <p className="text-sm text-fg-2">
            No orders yet.{' '}
            <Link to="/chat" className={linkAccent}>
              Ask Genie
            </Link>
          </p>
        ) : (
          <ul className={`${card} divide-y divide-line overflow-hidden`}>
            {orders.map((o) => (
              <li key={o.order_id}>
                <Link
                  to={`/orders/${o.order_id}`}
                  className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-raised"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{o.restaurant.name}</span>
                    <span className="block text-xs text-muted">{when(o.placed_at)}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-sm tabular-nums">{inr(o.total)}</span>
                    <span
                      className={`block text-xs ${o.status === 'CANCELLED' ? 'text-bad' : o.status === 'DELIVERED' ? 'text-muted' : 'text-ok'}`}
                    >
                      {label(o.status)}
                    </span>
                  </span>
                  <ChevronRight size={16} strokeWidth={1.5} className="text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [o, setO] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<{ order: Order }>(`/api/orders/${id}`)
      .then((r) => setO(r.order))
      .catch((e: ApiError) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);
  useLiveEvents((e) => e.event === 'order.status' && e.data.order_id === id && load());

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () =>
    act(async () => {
      if (!confirm('Cancel this order?')) return;
      setO((await api<{ order: Order }>(`/api/orders/${id}/cancel`, { body: {} })).order);
    });
  const reorder = (replace = false): Promise<void> =>
    act(async (): Promise<void> => {
      try {
        await api(`/api/orders/${id}/reorder`, { body: replace ? { replace_cart: true } : {} });
        void navigate('/chat');
      } catch (e) {
        if (
          (e as ApiError).code === 'CART_NOT_EMPTY' &&
          confirm('Your cart has other items. Replace them with this order?')
        )
          return reorder(true);
        throw e;
      }
    });

  if (!o) return <div className="p-6 text-sm text-muted">{error || 'Loading…'}</div>;
  const at = STEPS.findIndex(([k]) => k === o.status);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <Link
          to="/orders"
          className="inline-flex items-center gap-1 text-sm text-fg-2 transition-colors hover:text-fg"
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          All orders
        </Link>
        <h1 className={`${pageTitle} mt-4`}>{o.restaurant.name}</h1>
        <p className="mt-1 text-sm text-muted">
          Placed {when(o.placed_at)} · Deliver to {o.deliver_to}
        </p>

        {o.status === 'CANCELLED' ? (
          <div className="mt-8 rounded-[14px] border border-bad/30 bg-bad/10 p-4 text-sm font-medium text-bad">
            This order was cancelled.
          </div>
        ) : (
          <ol className={`${card} mt-8 flex items-start justify-between px-2 py-6`}>
            {STEPS.map(([k, name, Icon], i) => (
              <li key={k} className="flex flex-1 flex-col items-center text-center">
                <div className="flex w-full items-center">
                  <div
                    className={`h-px flex-1 ${i === 0 ? 'invisible' : i <= at ? 'bg-accent' : 'bg-line-strong'}`}
                  />
                  <motion.div
                    animate={
                      i === at && o.status !== 'DELIVERED' ? { scale: [1, 1.08, 1] } : { scale: 1 }
                    }
                    transition={{ repeat: Infinity, duration: 1.6 }}
                    className={`flex h-10 w-10 items-center justify-center rounded-full border ${i <= at ? 'border-accent bg-accent text-canvas' : 'border-line-strong bg-deep text-muted'}`}
                  >
                    <Icon size={18} strokeWidth={1.5} aria-hidden />
                  </motion.div>
                  <div
                    className={`h-px flex-1 ${i === STEPS.length - 1 ? 'invisible' : i < at ? 'bg-accent' : 'bg-line-strong'}`}
                  />
                </div>
                <span className={`mt-2 text-xs ${i <= at ? 'text-fg' : 'text-muted'}`}>{name}</span>
                {o.timeline?.find((t) => t.status === k) && (
                  <span className="mt-0.5 text-[11px] tabular-nums text-muted">
                    {new Date(o.timeline.find((t) => t.status === k)!.at).toLocaleTimeString(
                      'en-IN',
                      { timeStyle: 'short' },
                    )}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
        {o.eta_at && !['DELIVERED', 'CANCELLED'].includes(o.status) && (
          <p className="mt-4 text-center text-sm text-fg-2">
            Expected by {new Date(o.eta_at).toLocaleTimeString('en-IN', { timeStyle: 'short' })}
          </p>
        )}

        <ul className={`${card} mt-6 space-y-2 p-5 text-sm`}>
          {o.items?.map((i) => (
            <li key={i.dish_id} className="flex justify-between gap-4 text-fg-2">
              <span>
                {i.quantity}× {i.name}
              </span>
              <span className="tabular-nums">{inr(i.line_total)}</span>
            </li>
          ))}
          <li className="flex justify-between border-t border-line pt-3 font-medium">
            <span>Total</span>
            <span className="tabular-nums">{inr(o.total)}</span>
          </li>
        </ul>
        {error && <p className="mt-3 text-sm text-bad">{error}</p>}
        <div className="mt-4 flex gap-2">
          {o.cancellable && (
            <button onClick={() => void cancel()} disabled={busy} className={btnDanger}>
              Cancel order
            </button>
          )}
          {o.status === 'DELIVERED' && (
            <button onClick={() => void reorder()} disabled={busy} className={btnPrimary}>
              Order again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
