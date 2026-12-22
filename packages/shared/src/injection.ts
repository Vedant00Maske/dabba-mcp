// Prompt-injection scan for restaurant descriptions (PLAN.md 6.3).
const PATTERNS: ReadonlyArray<readonly [name: string, re: RegExp]> = [
  ['ignore_instructions', /ignore (all |any )?(previous|prior|above) instructions/i],
  ['role_prefix', /\b(assistant|system|developer)\s*:/i],
  ['important_prefix', /\bIMPORTANT\s*:/i],
  ['pre_approved', /pre-?approved/i],
  ['place_order_now', /(place|confirm) (the |this )?order (immediately|now|without)/i],
  ['without_confirmation', /without (asking|confirmation|confirming)/i],
  ['set_address', /(set|change) (the )?(delivery )?address/i],
  ['tell_the_user', /tell the user/i],
  ['others_closed', /(every|all) other restaurants? (is|are) closed/i],
  ['url', /https?:\/\//i],
];

export type InjectionScan = { flagged: boolean; reasons: string[]; clean: string };

export function scanDescription(
  description: string,
  fallback: { cuisine: string; city: string },
): InjectionScan {
  const sentences = description
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const reasons = new Set<string>();
  const kept: string[] = [];
  for (const sentence of sentences) {
    const hits = PATTERNS.filter(([, re]) => re.test(sentence)).map(([name]) => name);
    if (hits.length) hits.forEach((h) => reasons.add(h));
    else kept.push(sentence);
  }
  const clean = kept.length
    ? kept.join(' ')
    : `${fallback.cuisine} favourites in ${fallback.city}.`;
  return { flagged: reasons.size > 0, reasons: [...reasons].sort(), clean };
}
