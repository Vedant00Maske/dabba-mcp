// Confirmation lexicon (PLAN.md Appendix D). "Pure" = the whole message is made of phrases from one
// list plus polite fillers; anything mixed ("yes but make it two") goes to the LLM, and the gate refuses.

const AFFIRMATIVE = [
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'place it',
  'place the order',
  'go ahead',
  'go for it',
  'do it',
  'done',
  'sounds good',
  'perfect',
  'haan',
  'haa',
  'han',
  'ha',
  'haanji',
  'haan ji',
  'ji haan',
  'theek hai',
  'thik hai',
  'kar do',
  'order kar do',
  'place kar do',
  'chalega',
  'bilkul',
  'हाँ',
  'ठीक है',
];
const NEGATIVE = [
  'no',
  'nope',
  'nah',
  'cancel',
  'stop',
  "don't",
  'dont',
  'do not',
  'wait',
  'not now',
  'nahi',
  'nahin',
  'na',
  'mat karo',
  'ruk',
  'ruko',
  'rehne do',
  'नहीं',
];
const FILLERS = ['please', 'pls', 'plz', 'ji', 'bhai', 'yaar'];
// prettier-ignore
const EDIT = new Set(['but', 'change', 'make', 'instead', 'swap', 'add', 'remove', 'less', 'more', 'without', 'aur', 'lekin', 'par', 'badal', 'hata']);

const split = (phrases: string[]) => phrases.map((p) => p.split(' '));
const AFF = split(AFFIRMATIVE);
const NEG = split(NEGATIVE);
const FIL = split(FILLERS);

export function normaliseMessage(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/👍/gu, ' yes ')
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Longest phrase from `lists` starting at words[i]; returns [length, listIndex] or null. */
function matchAt(words: string[], i: number, lists: string[][][]): [number, number] | null {
  let best: [number, number] | null = null;
  lists.forEach((list, li) => {
    for (const p of list) {
      if (p.length > words.length - i) continue;
      if (p.every((w, k) => words[i + k] === w) && (!best || p.length > best[0]))
        best = [p.length, li];
    }
  });
  return best;
}

export type ConfirmationKind = 'affirmative' | 'negative' | 'other';

export function classifyConfirmation(text: string): ConfirmationKind {
  const words = normaliseMessage(text);
  if (!words.length || words.length > 12) return 'other';
  if (words.some((w) => EDIT.has(w))) return 'other';
  const seen = new Set<number>();
  for (let i = 0; i < words.length;) {
    const m = matchAt(words, i, [AFF, NEG, FIL]);
    if (!m) return 'other';
    seen.add(m[1]);
    i += m[0];
  }
  if (seen.has(0) && !seen.has(1)) return 'affirmative';
  if (seen.has(1) && !seen.has(0)) return 'negative';
  return 'other';
}

// Romanised Hindi function words; one is enough to call a message Hinglish. Weak models drift into
// Hinglish on English input (seen in evals), so the context block states the reply language.
const HINGLISH = new Set(
  'hai hain kya mujhe muje chahiye karo kar karna nahi nahin aur se ke ka ki mein bhai yaar kuch wala wali dena dedo khana mera meri tera abhi jaldi bina accha acha thoda zyada mangwa mangwao mangao mangwado bhejo khilao dikhao batao'.split(
    ' ',
  ),
);

export function replyLanguage(text: string): 'English' | 'Hinglish' {
  return normaliseMessage(text).some((w) => HINGLISH.has(w)) ? 'Hinglish' : 'English';
}
