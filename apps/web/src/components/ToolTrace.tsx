import { useState } from 'react';
import type { ToolRow } from '../lib/types';

const ICON: Record<string, string> = {
  search_restaurants: '🔍',
  get_menu: '📋',
  add_to_cart: '➕',
  update_cart_item: '✏️',
  clear_cart: '🗑️',
  preview_order: '🧾',
  place_order: '✅',
  track_order: '🛵',
  cancel_order: '✖️',
  reorder: '🔁',
};

function Row({ t }: { t: ToolRow }) {
  const [open, setOpen] = useState(false);
  const colour = !t.outcome
    ? 'text-stone-400'
    : t.outcome === 'ok'
      ? 'text-emerald-600'
      : t.outcome === 'error'
        ? 'text-red-600'
        : 'text-amber-600';
  return (
    <li className="rounded-lg border border-stone-200 bg-white p-2 text-xs">
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 text-left">
        <span>{ICON[t.name] ?? '⚙️'}</span>
        <span className="min-w-0 flex-1">
          <span className="font-mono font-medium">{t.name}</span>
          <span className={`ml-1 ${colour}`}>{t.outcome ? (t.code ?? t.outcome) : 'running…'}</span>
          {t.summary && <span className="block text-stone-600">{t.summary}</span>}
        </span>
        {t.latency_ms !== undefined && <span className="text-stone-400">{t.latency_ms} ms</span>}
      </button>
      {open && (
        <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-stone-50 p-1.5 text-[11px] text-stone-600">
          {t.args_summary || '(no arguments)'}
        </pre>
      )}
    </li>
  );
}

export function ToolTrace({ turns }: { turns: ToolRow[][] }) {
  const shown = turns.filter((t) => t.length);
  if (!shown.length)
    return <p className="text-xs text-stone-500">Tool calls Genie makes will show here.</p>;
  return (
    <div className="space-y-3">
      {shown.map((rows, i) => (
        <ol key={i} className="space-y-1.5">
          {rows.map((t) => (
            <Row key={t.id} t={t} />
          ))}
        </ol>
      ))}
    </div>
  );
}
