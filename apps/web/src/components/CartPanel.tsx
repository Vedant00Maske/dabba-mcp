// Live cart (PLAN.md 16.2): steppers send REST changes; the cart version keeps Genie in sync via its context block.
// "Checkout" here is the plain REST flow (preview → confirm), with the extra tick for high totals.
import { useState } from 'react';
import { Minus, Plus, TriangleAlert } from 'lucide-react';
import { api, ApiError, inr } from '../lib/api';
import { btnPrimary } from '../lib/ui';
import type { Cart, Order, Preview } from '../lib/types';
import { PreviewCard } from './PreviewCard';

const stepper =
  'flex h-full w-7 items-center justify-center text-fg-2 transition-colors hover:text-fg disabled:opacity-40';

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
      <p className="text-sm leading-5 text-muted">
        Your cart is empty. Ask Genie for something, or tap “+ Add” on a dish.
      </p>
    );

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <span className="font-medium">{cart.restaurant.name}</span>
        <button
          onClick={clear}
          disabled={busy}
          className="text-xs text-muted transition-colors hover:text-bad"
        >
          Clear
        </button>
      </div>
      {!cart.restaurant.is_open && (
        <p className="rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-xs text-warn">
          This restaurant is closed right now.
        </p>
      )}
      <ul className="space-y-2">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              {i.name}
              {i.acknowledged_warnings.length > 0 && (
                <span
                  title="Added with your acknowledgement"
                  className="ml-1 inline-block align-[-2px] text-warn"
                >
                  <TriangleAlert
                    size={14}
                    strokeWidth={1.5}
                    aria-label="Added with your acknowledgement"
                  />
                </span>
              )}
              <span className="block text-xs tabular-nums text-muted">
                {inr(i.unit_price)} each
              </span>
            </span>
            <span className="flex h-8 items-center rounded-lg border border-line-strong bg-deep">
              <button
                onClick={() => void setQty(i.dish_id, i.quantity - 1)}
                disabled={busy}
                className={stepper}
                aria-label="Decrease"
              >
                <Minus size={14} strokeWidth={1.5} aria-hidden />
              </button>
              <span className="w-5 text-center tabular-nums">{i.quantity}</span>
              <button
                onClick={() => void setQty(i.dish_id, i.quantity + 1)}
                disabled={busy || i.quantity >= 20}
                className={stepper}
                aria-label="Increase"
              >
                <Plus size={14} strokeWidth={1.5} aria-hidden />
              </button>
            </span>
            <span className="w-14 text-right tabular-nums">{inr(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-line pt-3 font-medium">
        <span>Total</span>
        <span className="tabular-nums">{inr(cart.total)}</span>
      </div>
      {cart.eta_minutes != null && (
        <p className="text-xs text-muted">About {cart.eta_minutes} min to you</p>
      )}
      {error && <p className="text-xs text-bad">{error}</p>}
      {preview ? (
        <PreviewCard
          p={preview}
          busy={busy || (preview.requires_extra_confirmation && !ack)}
          onConfirm={() => void place()}
          onChange={() => setPreview(null)}
        >
          {preview.requires_extra_confirmation && (
            <label className="mt-3 flex items-center gap-2 text-xs text-fg-2">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
              confirm the total of {inr(preview.total)}
            </label>
          )}
        </PreviewCard>
      ) : (
        <button onClick={() => void checkout()} disabled={busy} className={`${btnPrimary} w-full`}>
          Review order
        </button>
      )}
    </div>
  );
}
