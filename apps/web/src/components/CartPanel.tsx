// Live cart (PLAN.md 16.2): steppers send REST changes; the cart version keeps Genie in sync via its context block.
// "Checkout" here is the plain REST flow (preview → confirm), with the extra tick for high totals.
import { useState } from 'react';
import { api, ApiError, inr } from '../lib/api';
import type { Cart, Order, Preview } from '../lib/types';
import { PreviewCard } from './PreviewCard';

export function CartPanel({
  cart,
  onCart,
  onPlaced,
}: {
  cart: Cart | null;
  onCart: (c: Cart) => void;
  onPlaced: (o: Order) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<void>) => {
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
  const setQty = (dishId: string, quantity: number) =>
    run(async () => {
      setPreview(null);
      const r = await api<{ cart: Cart }>(
        `/api/cart/items/${dishId}`,
        quantity ? { method: 'PATCH', body: { quantity } } : { method: 'DELETE' },
      );
      onCart(r.cart);
    });
  const clear = () =>
    run(async () => {
      setPreview(null);
      onCart((await api<{ cart: Cart }>('/api/cart', { method: 'DELETE' })).cart);
    });
  const checkout = () =>
    run(async () => {
      setAck(false);
      setPreview(await api<Preview>('/api/checkout/preview', { body: {} }));
    });
  const place = () =>
    run(async () => {
      const r = await api<{ order: Order }>('/api/orders', {
        body: {
          confirmation_id: preview!.confirmation_id,
          ...(preview!.requires_extra_confirmation ? { acknowledged_total: preview!.total } : {}),
        },
      });
      setPreview(null);
      onPlaced(r.order);
    });

  if (!cart || !cart.restaurant || !cart.items.length)
    return (
      <p className="text-sm text-stone-500">
        Your cart is empty. Ask Genie for something, or tap “+ Add” on a dish.
      </p>
    );

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{cart.restaurant.name}</span>
        <button
          onClick={clear}
          disabled={busy}
          className="text-xs text-stone-500 hover:text-red-600"
        >
          Clear
        </button>
      </div>
      {!cart.restaurant.is_open && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-700">
          This restaurant is closed right now.
        </p>
      )}
      <ul className="space-y-2">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              {i.name}
              {i.acknowledged_warnings.length > 0 && (
                <span title="Added with your acknowledgement"> ⚠️</span>
              )}
              <span className="block text-xs text-stone-500">{inr(i.unit_price)} each</span>
            </span>
            <span className="flex items-center rounded-lg border border-stone-300">
              <button
                onClick={() => void setQty(i.dish_id, i.quantity - 1)}
                disabled={busy}
                className="px-2"
                aria-label="Decrease"
              >
                −
              </button>
              <span className="w-5 text-center">{i.quantity}</span>
              <button
                onClick={() => void setQty(i.dish_id, i.quantity + 1)}
                disabled={busy || i.quantity >= 20}
                className="px-2"
                aria-label="Increase"
              >
                +
              </button>
            </span>
            <span className="w-14 text-right">{inr(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-stone-200 pt-2 font-semibold">
        <span>Total</span>
        <span>{inr(cart.total)}</span>
      </div>
      {cart.eta_minutes != null && (
        <p className="text-xs text-stone-500">About {cart.eta_minutes} min to you</p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
      {preview ? (
        <PreviewCard
          p={preview}
          busy={busy || (preview.requires_extra_confirmation && !ack)}
          onConfirm={() => void place()}
          onChange={() => setPreview(null)}
        >
          {preview.requires_extra_confirmation && (
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
              confirm the total of {inr(preview.total)}
            </label>
          )}
        </PreviewCard>
      ) : (
        <button
          onClick={() => void checkout()}
          disabled={busy}
          className="w-full rounded-lg bg-brand-600 py-2 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          Review order
        </button>
      )}
    </div>
  );
}
