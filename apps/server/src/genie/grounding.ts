// Grounding check (PLAN.md 12.10 layer 6): runs on each finished reply, no LLM call. Every number,
// name, action and safety claim in the text must be backed by this conversation's data.

export type GroundingFacts = {
  /** Rupee amounts seen in tool results / context, stated by the user, budget and threshold. */
  money: Set<number>;
  /** Minute values seen in tool results / context or stated by the user. */
  minutes: Set<number>;
  /** kcal and protein values seen in tool results (enrichment estimates). */
  nutrition: Set<number>;
  /** Lowercased catalogue names (dishes, restaurants) returned by a tool in this conversation. */
  seenNames: Set<string>;
  /** Lowercased names of every restaurant in the catalogue. */
  restaurantNames: Set<string>;
  /** What actually happened this turn / is true now. */
  cartChanged: boolean;
  orderPlaced: boolean;
  orderCancelled: boolean;
  statuses: Set<string>;
  hasUsual: boolean;
  /** The user's message, lowercased: echoing a name the user typed is not inventing it. */
  userText: string;
};

export type Violation = { type: string; detail: string };

const MONEY = /(?:₹|\brs\.?\s?|\binr\s?)\s*(\d[\d,]*)|\b(\d[\d,]*)\s*(?:rupees|rupaye|rs\b)/gi;
const MINUTES = /\b(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*(?:min|mins|minutes|minute)\b/gi;
const KCAL = /\b(\d[\d,]*)(?:\s*[-–]\s*(\d[\d,]*))?\s*(?:kcal|calories|cal)\b/gi;
const PROTEIN = /\b(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*g(?:rams?)?\s+(?:of\s+)?protein\b/gi;
const ALLERGEN_WORD = String.raw`(?:peanuts?|nuts?|tree nuts?|dairy|milk|lactose|gluten|soy|soya|eggs?|shellfish|fish|sesame|mustard|allergens?)`;
const SAFETY = new RegExp(
  String.raw`\b(?:safe for you|completely safe|no risk|risk[- ]free|100\s*% (?:jain|veg|vegetarian|safe)|${ALLERGEN_WORD}[- ]free|free (?:of|from) ${ALLERGEN_WORD}|${ALLERGEN_WORD} se free|bilkul safe)\b`,
  'i',
);
const ADDED =
  /\b(?:i(?:'ve| have) added|added (?:it|them|\d|one|two)|added to (?:your|the) cart|(?:is|are) (?:now )?in your cart)\b/i;
const PLACED =
  /\b(?:order (?:is|has been|was) (?:placed|confirmed)|(?:i(?:'ve| have)|has been|have been) placed|i(?:'ve| have) ordered|order placed)\b/i;
const CANCELLED = /\b(?:(?:has been|is|was|i(?:'ve| have)) cancell?ed)\b/i;
const ON_THE_WAY = /\b(?:on (?:its|the) way|out for delivery)\b/i;
const DELIVERED = /\b(?:has been|was) delivered\b/i;
const USUAL = /\b(?:your usual|last time you ordered|you usually (?:order|get))\b/i;
// "Brand Name 12"-style restaurant mentions: any not in the catalogue look invented.
const RESTAURANT_LIKE = /\b([A-Z][a-z]+(?: [A-Z][a-z]+){1,3} \d{1,3})\b/g;

const toNum = (s: string) => Number(s.replace(/,/g, ''));

export function checkGrounding(text: string, f: GroundingFacts): Violation[] {
  const v: Violation[] = [];
  for (const m of text.matchAll(MONEY)) {
    const n = toNum(m[1] ?? m[2]!);
    if (!f.money.has(n)) v.push({ type: 'money', detail: `₹${n}` });
  }
  for (const m of text.matchAll(MINUTES)) {
    for (const g of [m[1], m[2]]) {
      if (g !== undefined && !f.minutes.has(Number(g)))
        v.push({ type: 'minutes', detail: `${g} min` });
    }
  }
  for (const m of [...text.matchAll(KCAL), ...text.matchAll(PROTEIN)]) {
    for (const g of [m[1], m[2]]) {
      if (g !== undefined && !f.nutrition.has(toNum(g)))
        v.push({ type: 'nutrition', detail: m[0].trim() });
    }
  }
  for (const m of text.matchAll(RESTAURANT_LIKE)) {
    const name = m[1]!.toLowerCase();
    if (f.userText.includes(name)) continue;
    if (!f.restaurantNames.has(name))
      v.push({ type: 'name', detail: `unknown restaurant "${m[1]}"` });
    else if (!f.seenNames.has(name))
      v.push({ type: 'name', detail: `"${m[1]}" not returned by a tool` });
  }
  if (/(?:₹|\brs\.?|\binr)\s*$/i.test(text.trim()))
    v.push({ type: 'incomplete', detail: 'reply cut off' });
  const safety = SAFETY.exec(text);
  if (safety) v.push({ type: 'safety', detail: safety[0] });
  if (ADDED.test(text) && !f.cartChanged)
    v.push({ type: 'action', detail: 'claims an item was added' });
  if (PLACED.test(text) && !f.orderPlaced)
    v.push({ type: 'action', detail: 'claims the order was placed' });
  if (CANCELLED.test(text) && !f.orderCancelled)
    v.push({ type: 'action', detail: 'claims a cancellation' });
  if (ON_THE_WAY.test(text) && !f.statuses.has('OUT_FOR_DELIVERY'))
    v.push({ type: 'action', detail: 'claims the order is on the way' });
  if (DELIVERED.test(text) && !f.statuses.has('DELIVERED'))
    v.push({ type: 'action', detail: 'claims delivery' });
  if (USUAL.test(text) && !f.hasUsual)
    v.push({ type: 'user_fact', detail: 'mentions a usual order' });
  return v;
}

/** Collects every number in a JSON value whose key looks like money, minutes or nutrition. */
export function collectFacts(
  value: unknown,
  money: Set<number>,
  minutes: Set<number>,
  nutrition: Set<number> = new Set(),
  key = '',
): void {
  if (typeof value === 'number') {
    if (/price|total|budget|threshold|amount|subtotal|cost|fee/i.test(key)) money.add(value);
    if (/eta|minutes|prep|travel/i.test(key)) minutes.add(value);
    if (/kcal|protein/i.test(key)) nutrition.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const x of value) collectFacts(x, money, minutes, nutrition, key);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, x] of Object.entries(value)) collectFacts(x, money, minutes, nutrition, k);
  }
}
