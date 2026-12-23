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
      <span className="mx-0.5 inline-flex items-center gap-1 rounded-md bg-stone-100 px-1.5 py-0.5 text-sm font-medium">
        🏪 {r.name}
        <span className="text-xs font-normal text-stone-500">
          {r.cuisine} · ★{r.rating}
        </span>
      </span>
    );
  const kcal = r.nutrition && kcalLabel(r.nutrition);
  const title = [r.about, kcal?.long].filter(Boolean).join('\n');
  return (
    <span
      className="mx-0.5 inline-flex items-center gap-1.5 rounded-md border border-brand-100 bg-brand-50 px-1.5 py-0.5 text-sm"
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
      <span className="text-xs text-stone-500">{r.restaurant.name}</span>
      <span className="font-semibold text-brand-700">{inr(r.price)}</span>
      {kcal && <span className="text-xs text-stone-500">{kcal.short}</span>}
      {onAdd && (
        <button
          onClick={() => onAdd(r.id)}
          className="rounded bg-brand-600 px-1.5 text-xs font-medium text-white hover:bg-brand-700"
          title="Add to cart"
        >
          + Add
        </button>
      )}
    </span>
  );
}
