import { Plus, Star, Store } from 'lucide-react';
import { inr } from '../lib/api';
import type { Nutrition, Ref } from '../lib/types';

/** PLAN.md 6.4.3 step 7: "≈ 520 kcal (450–640) · estimate · 3 sources"; low confidence → range only. */
export function kcalLabel(n: Nutrition): { short: string; long: string } {
  const src = `${n.sources} source${n.sources === 1 ? '' : 's'}`;
  if ('kcal' in n) {
    const [lo, hi] = n.kcal_range;
    return n.confidence === 'high'
      ? { short: `≈ ${n.kcal} kcal`, long: `≈ ${n.kcal} kcal (${lo}–${hi}) · estimate · ${src}` }
      : { short: `${lo}–${hi} kcal`, long: `${lo}–${hi} kcal · estimate, low confidence · ${src}` };
  }
  return {
    short: `${n.kcal_per_100g} kcal/100 g`,
    long: `≈ ${n.kcal_per_100g} kcal per 100 g · estimate${n.confidence === 'low' ? ', low confidence' : ''} · ${src}`,
  };
}

export function RefChip({ r, onAdd }: { r: Ref; onAdd?: (dishId: string) => void }) {
  if (r.kind === 'restaurant')
    return (
      <span className="mx-0.5 inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-1.5 py-0.5 align-middle text-sm font-medium">
        <Store size={14} strokeWidth={1.5} className="text-muted" aria-hidden />
        {r.name}
        <span className="inline-flex items-center gap-0.5 text-xs font-normal text-muted">
          {r.cuisine} · <Star size={12} strokeWidth={1.5} aria-label="rating" />
          {r.rating}
        </span>
      </span>
    );
  const kcal = r.nutrition && kcalLabel(r.nutrition);
  const title = [r.about, kcal?.long].filter(Boolean).join('\n');
  return (
    <span
      className="mx-0.5 inline-flex flex-wrap items-center gap-x-1.5 rounded-md border border-line-strong bg-raised px-1.5 py-0.5 align-middle text-sm"
      title={title || undefined}
    >
      {r.image && (
        // Photo credit (CC licence): the thumbnail links to the file's Commons page.
        <a
          href={r.image.sourceUrl}
          target="_blank"
          rel="noreferrer"
          title={`Photo: ${r.image.credit} (${r.image.license})`}
        >
          <img src={r.image.url} alt="" className="h-5 w-5 rounded object-cover" loading="lazy" />
        </a>
      )}
      <span className="font-medium">{r.name}</span>
      <span className="text-xs text-muted">{r.restaurant.name}</span>
      <span className="font-medium tabular-nums text-accent">{inr(r.price)}</span>
      {kcal && <span className="text-xs text-muted">{kcal.short}</span>}
      {onAdd && (
        <button
          onClick={() => onAdd(r.id)}
          className="inline-flex h-5 items-center gap-0.5 rounded bg-accent pl-1 pr-1.5 text-xs font-medium text-canvas transition-colors hover:bg-accent-hover"
          title="Add to cart"
        >
          <Plus size={12} strokeWidth={2} aria-hidden />
          Add
        </button>
      )}
    </span>
  );
}
