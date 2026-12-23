// Order history and the live tracker (PLAN.md 16.1): status steps animate from the /api/events stream.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { motion } from 'motion/react';
import { api, ApiError, inr } from '../lib/api';
import { useLiveEvents } from '../lib/events';
import type { Order, OrderStatus } from '../lib/types';

const STEPS: Array<[OrderStatus, string, string]> = [
  ['PLACED', 'Placed', '🧾'],
  ['ACCEPTED', 'Accepted', '👍'],
  ['PREPARING', 'Preparing', '👩‍🍳'],
  ['OUT_FOR_DELIVERY', 'On the way', '🛵'],
  ['DELIVERED', 'Delivered', '🏠'],
];
const label = (s: OrderStatus) =>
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
    <div className="mx-auto h-full max-w-2xl overflow-y-auto p-6">
      <h1 className="mb-4 text-xl font-semibold">Your orders</h1>
      {orders === null ? (
        <p className="text-stone-500">Loading…</p>
      ) : !orders.length ? (
        <p className="text-stone-500">
          No orders yet.{' '}
          <Link to="/" className="text-brand-600 hover:underline">
            Ask Genie
          </Link>
        </p>
      ) : (
        <ul className="space-y-2">
          {orders.map((o) => (
            <li key={o.order_id}>
              <Link
                to={`/orders/${o.order_id}`}
                className="flex items-center justify-between rounded-xl border border-stone-200 bg-white p-4 hover:border-brand-500"
              >
                <span>
                  <span className="font-medium">{o.restaurant.name}</span>
                  <span className="block text-xs text-stone-500">{when(o.placed_at)}</span>
                </span>
                <span className="text-right">
                  <span className="font-semibold">{inr(o.total)}</span>
                  <span
                    className={`block text-xs ${o.status === 'CANCELLED' ? 'text-red-600' : o.status === 'DELIVERED' ? 'text-stone-500' : 'text-emerald-600'}`}
                  >
                    {label(o.status)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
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
        void navigate('/');
      } catch (e) {
        if (
          (e as ApiError).code === 'CART_NOT_EMPTY' &&
          confirm('Your cart has other items. Replace them with this order?')
        )
          return reorder(true);
        throw e;
      }
    });

  if (!o) return <div className="p-6 text-stone-500">{error || 'Loading…'}</div>;
  const at = STEPS.findIndex(([k]) => k === o.status);
  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto p-6">
      <Link to="/orders" className="text-sm text-stone-500 hover:underline">
        ← All orders
      </Link>
      <h1 className="mt-2 text-xl font-semibold">{o.restaurant.name}</h1>
      <p className="text-sm text-stone-500">
        Placed {when(o.placed_at)} · Deliver to {o.deliver_to}
      </p>

      {o.status === 'CANCELLED' ? (
        <div className="mt-6 rounded-xl bg-red-50 p-4 font-medium text-red-700">
          This order was cancelled.
        </div>
      ) : (
        <ol className="mt-6 flex items-start justify-between">
          {STEPS.map(([k, name, icon], i) => (
            <li key={k} className="flex flex-1 flex-col items-center text-center">
              <div className="flex w-full items-center">
                <div
                  className={`h-1 flex-1 ${i === 0 ? 'invisible' : i <= at ? 'bg-brand-500' : 'bg-stone-200'}`}
                />
                <motion.div
                  animate={
                    i === at && o.status !== 'DELIVERED' ? { scale: [1, 1.15, 1] } : { scale: 1 }
                  }
                  transition={{ repeat: Infinity, duration: 1.6 }}
                  className={`flex h-10 w-10 items-center justify-center rounded-full text-lg ${i <= at ? 'bg-brand-500 text-white' : 'bg-stone-200'}`}
                >
                  {icon}
                </motion.div>
                <div
                  className={`h-1 flex-1 ${i === STEPS.length - 1 ? 'invisible' : i < at ? 'bg-brand-500' : 'bg-stone-200'}`}
                />
              </div>
              <span className={`mt-1 text-xs ${i <= at ? 'font-medium' : 'text-stone-400'}`}>
                {name}
              </span>
              {o.timeline?.find((t) => t.status === k) && (
                <span className="text-[10px] text-stone-400">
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
        <p className="mt-4 text-center text-sm">
          Expected by {new Date(o.eta_at).toLocaleTimeString('en-IN', { timeStyle: 'short' })}
        </p>
      )}

      <ul className="mt-6 space-y-1 rounded-xl border border-stone-200 bg-white p-4 text-sm">
        {o.items?.map((i) => (
          <li key={i.dish_id} className="flex justify-between">
            <span>
              {i.quantity}× {i.name}
            </span>
            <span>{inr(i.line_total)}</span>
          </li>
        ))}
        <li className="flex justify-between border-t border-stone-100 pt-2 font-semibold">
          <span>Total</span>
          <span>{inr(o.total)}</span>
        </li>
      </ul>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-4 flex gap-2">
        {o.cancellable && (
          <button
            onClick={() => void cancel()}
            disabled={busy}
            className="rounded-lg border border-red-300 px-4 py-2 text-sm text-red-700 hover:bg-red-50"
          >
            Cancel order
          </button>
        )}
        {o.status === 'DELIVERED' && (
          <button
            onClick={() => void reorder()}
            disabled={busy}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            Order again
          </button>
        )}
      </div>
    </div>
  );
}
