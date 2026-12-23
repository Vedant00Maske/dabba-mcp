import { motion } from 'motion/react';
import { inr } from '../lib/api';
import type { Preview } from '../lib/types';

const CHECK_LABEL: Record<string, string> = {
  diet: 'Diet',
  allergens: 'Allergies',
  restaurant_open: 'Restaurant open',
  max_total: 'Your price limit',
  max_eta: 'Your time limit',
  budget: 'Budget',
};

export function PreviewCard({
  p,
  onConfirm,
  onChange,
  busy,
  done,
  children,
}: {
  p: Preview;
  onConfirm?: () => void;
  onChange?: () => void;
  busy?: boolean;
  done?: string;
  children?: React.ReactNode;
}) {
  const checks = Object.entries(p.checks).filter(
    ([k, v]) => CHECK_LABEL[k] && typeof v === 'string' && v !== 'not set',
  );
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="my-2 rounded-xl border border-stone-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-2 text-sm font-semibold">🧾 Order preview · {p.restaurant.name}</div>
      {p.requires_extra_confirmation && (
        <div className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          This order is {inr(p.total)}
          {p.extra_reasons.length ? ` (${p.extra_reasons.join(', ').replaceAll('_', ' ')})` : ''}.
          Please confirm again.
        </div>
      )}
      <ul className="mb-2 space-y-1 text-sm">
        {p.items.map((i) => (
          <li key={i.dish_id} className="flex justify-between gap-2">
            <span>
              {i.quantity}× {i.name}
              {i.acknowledged_warnings.length > 0 && (
                <span title="Added with your acknowledgement"> ⚠️</span>
              )}
            </span>
            <span>{inr(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-stone-100 pt-2 text-sm font-semibold">
        <span>Total</span>
        <span>{inr(p.total)}</span>
      </div>
      <div className="mt-1 text-xs text-stone-500">
        Arrives in about {p.eta_minutes} min · Deliver to {p.deliver_to}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {checks.map(([k, v]) => (
          <li
            key={k}
            className={String(v).startsWith('pass') ? 'text-emerald-700' : 'text-amber-700'}
          >
            {String(v).startsWith('pass') ? '✓' : '!'} {CHECK_LABEL[k]}
          </li>
        ))}
      </ul>
      {children}
      {done ? (
        <div className="mt-3 text-sm font-medium text-stone-500">{done}</div>
      ) : (
        (onConfirm || onChange) && (
          <div className="mt-3 flex gap-2">
            {onConfirm && (
              <button
                onClick={onConfirm}
                disabled={busy}
                className="rounded-lg bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Confirm
              </button>
            )}
            {onChange && (
              <button
                onClick={onChange}
                disabled={busy}
                className="rounded-lg border border-stone-300 px-4 py-1.5 text-sm hover:bg-stone-50 disabled:opacity-50"
              >
                Change
              </button>
            )}
          </div>
        )
      )}
    </motion.div>
  );
}
