import { useState } from 'react';
import {
  Bike,
  BookOpen,
  CircleCheck,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ToolRow } from '../lib/types';

const ICON: Record<string, LucideIcon> = {
  search_restaurants: Search,
  get_menu: BookOpen,
  add_to_cart: Plus,
  update_cart_item: Pencil,
  clear_cart: Trash2,
  preview_order: Receipt,
  place_order: CircleCheck,
  track_order: Bike,
  cancel_order: X,
  reorder: RotateCcw,
};

function Row({ t }: { t: ToolRow }) {
  const [open, setOpen] = useState(false);
  const colour = !t.outcome
    ? 'text-muted'
    : t.outcome === 'ok'
      ? 'text-ok'
      : t.outcome === 'error'
        ? 'text-bad'
        : 'text-warn';
  const Icon = ICON[t.name] ?? Settings2;
  return (
    <li className="rounded-lg border border-line bg-surface p-2 text-xs">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 text-left"
      >
        <Icon size={14} strokeWidth={1.5} className="mt-px shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="font-mono text-fg">{t.name}</span>
          <span className={`ml-1 ${colour}`}>{t.outcome ? (t.code ?? t.outcome) : 'running…'}</span>
          {t.summary && <span className="mt-0.5 block leading-4 text-fg-2">{t.summary}</span>}
        </span>
        {t.latency_ms !== undefined && (
          <span className="font-mono tabular-nums text-muted">{t.latency_ms} ms</span>
        )}
      </button>
      {open && (
        <pre className="mt-2 whitespace-pre-wrap break-all rounded-md bg-deep p-2 font-mono text-[11px] text-fg-2">
          {t.args_summary || '(no arguments)'}
        </pre>
      )}
    </li>
  );
}

export function ToolTrace({ turns }: { turns: ToolRow[][] }) {
  const shown = turns.filter((t) => t.length);
  if (!shown.length)
    return <p className="text-xs text-muted">Tool calls Genie makes will show here.</p>;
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
