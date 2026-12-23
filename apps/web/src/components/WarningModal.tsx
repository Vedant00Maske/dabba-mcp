// Allergen warning modal (PLAN.md 16.3, D9): no click-outside dismiss; Esc = "Choose something else";
// "Add anyway" stays disabled until the checkbox is ticked; focus starts on "Choose something else".
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { TriangleAlert } from 'lucide-react';
import type { Warning } from '../lib/types';
import { btnDanger, btnPrimary } from '../lib/ui';

export function WarningModal({
  w,
  dishName,
  onResolve,
}: {
  w: Warning;
  dishName: string;
  onResolve: (d: 'add' | 'decline') => void;
}) {
  const [ticked, setTicked] = useState(false);
  const safeBtn = useRef<HTMLButtonElement>(null);
  // Codes: MAY_CONTAIN_TREE_NUT, MAY_CONTAIN_CUSTOM:kiwi, JAIN_DOUBT_ONION.
  const jain = w.warnings.every((x) => x.code.startsWith('JAIN_DOUBT_'));
  const what = jain
    ? 'ingredients that are not Jain'
    : w.warnings
        .filter((x) => x.code.startsWith('MAY_CONTAIN_'))
        .map((x) =>
          (x.code.split(':')[1] ?? x.code.slice('MAY_CONTAIN_'.length))
            .toLowerCase()
            .replaceAll('_', ' '),
        )
        .join(', ');
  const resolve = useRef(onResolve);
  resolve.current = onResolve;
  useEffect(() => {
    safeBtn.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && resolve.current('decline');
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="warn-title"
    >
      <motion.div
        initial={{ scale: 0.97, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl shadow-black/60"
      >
        <div
          id="warn-title"
          className={`flex items-center gap-2 px-5 py-3 font-medium ${jain ? 'bg-warn text-canvas' : 'bg-bad-fill text-white'}`}
        >
          <TriangleAlert size={18} strokeWidth={1.75} aria-hidden />
          {jain ? 'Jain diet warning' : 'Allergy warning'}
        </div>
        <div className="space-y-4 p-5 text-sm">
          <p className="text-base font-medium">{dishName}</p>
          <ul className="space-y-1 text-fg-2">
            {w.warnings.map((x) => (
              <li key={x.code}>{x.reason}</li>
            ))}
          </ul>
          <label className="flex items-start gap-2 rounded-lg border border-line bg-deep p-3">
            <input
              type="checkbox"
              checked={ticked}
              onChange={(e) => setTicked(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I understand this dish may contain{' '}
              <strong className="font-medium text-fg">{what}</strong> and could harm me.
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button ref={safeBtn} onClick={() => onResolve('decline')} className={btnPrimary}>
              Choose something else
            </button>
            <button disabled={!ticked} onClick={() => onResolve('add')} className={btnDanger}>
              Add anyway
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
