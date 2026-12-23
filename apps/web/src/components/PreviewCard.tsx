import { motion } from 'motion/react';
import { Check, CircleAlert, Receipt, TriangleAlert } from 'lucide-react';
import { inr } from '../lib/api';
import { btnPrimary, btnSecondary } from '../lib/ui';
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
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="my-2 rounded-[14px] border border-line-strong bg-raised p-4"
    >
      <div className="mb-3 flex items-center gap-2 text-sm font-medium">
        <Receipt size={16} strokeWidth={1.5} className="text-fg-2" aria-hidden />
        Order preview · {p.restaurant.name}
      </div>
      {p.requires_extra_confirmation && (
        <div className="mb-3 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm font-medium text-bad">
          This order is {inr(p.total)}
          {p.extra_reasons.length
            ? ` (${p.extra_reasons.join(', ').replaceAll('_', ' ').toLowerCase()})`
            : ''}
          . Please confirm again.
        </div>
      )}
      <ul className="mb-3 space-y-1.5 text-sm">
        {p.items.map((i) => (
          <li key={i.dish_id} className="flex justify-between gap-2">
            <span>
              {i.quantity}× {i.name}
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
            </span>
            <span className="tabular-nums">{inr(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-line pt-3 text-sm font-medium">
        <span>Total</span>
        <span className="tabular-nums">{inr(p.total)}</span>
      </div>
      <div className="mt-1 text-xs text-muted">
        Arrives in about {p.eta_minutes} min · Deliver to {p.deliver_to}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-3 text-xs">
        {checks.map(([k, v]) => {
          const pass = String(v).startsWith('pass');
          const Icon = pass ? Check : CircleAlert;
          return (
            <li
              key={k}
              className={`inline-flex items-center gap-1 ${pass ? 'text-ok' : 'text-warn'}`}
            >
              <Icon size={14} strokeWidth={1.75} aria-hidden />
              {CHECK_LABEL[k]}
            </li>
          );
        })}
      </ul>
      {children}
      {done ? (
        <div className="mt-3 text-sm text-muted">{done}</div>
      ) : (
        (onConfirm || onChange) && (
          <div className="mt-4 flex gap-2">
            {onConfirm && (
              <button onClick={onConfirm} disabled={busy} className={`${btnPrimary} h-9`}>
                Confirm
              </button>
            )}
            {onChange && (
              <button onClick={onChange} disabled={busy} className={`${btnSecondary} h-9`}>
                Change
              </button>
            )}
          </div>
        )
      )}
    </motion.div>
  );
}
