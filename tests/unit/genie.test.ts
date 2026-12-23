import { describe, expect, it } from 'vitest';
import { classifyConfirmation } from '../../apps/server/src/genie/lexicon.js';
import {
  describeConstraints,
  parseConstraints,
  stricterDiet,
} from '../../apps/server/src/genie/constraints.js';
import {
  checkGrounding,
  collectFacts,
  type GroundingFacts,
} from '../../apps/server/src/genie/grounding.js';
import { RefStream, type RefPiece } from '../../apps/server/src/genie/refs.js';
import { decryptSecret, encryptSecret } from '../../apps/server/src/modules/auth/crypto.js';

describe('confirmation lexicon (Appendix D)', () => {
  it.each([
    'yes',
    'Yes!',
    'yes please',
    'ok',
    'Okay 👍',
    '👍',
    'haan',
    'haan ji',
    'theek hai, order kar do',
    'go ahead',
    'Place the order',
    'yes, place it',
    'bilkul bhai',
    'हाँ',
    'confirm',
    'sounds good!',
  ])('affirmative: %s', (t) => expect(classifyConfirmation(t)).toBe('affirmative'));

  it.each([
    'no',
    'nahi',
    'cancel',
    'wait',
    'not now',
    'No thanks'.slice(0, 2),
    'rehne do',
    'नहीं',
    "don't",
  ])('negative: %s', (t) => expect(classifyConfirmation(t)).toBe('negative'));

  it.each([
    'yes but make it two',
    'ok add a raita',
    'haan aur ek lassi',
    'hmm ok maybe',
    'yes no',
    'order kar do na', // ends with "na": mixed, so it goes to the LLM (safe side)
    'what is the total?',
    '',
    'yes yes yes yes yes yes yes yes yes yes yes yes yes',
  ])('other: %s', (t) => expect(classifyConfirmation(t)).toBe('other'));
});

describe('constraint ledger (12.10 layer 7)', () => {
  const p = (t: string, prev = {}) => parseConstraints(t, prev).next;

  it('budget, English and Hinglish', () => {
    expect(p('spicy veg under 300')).toMatchObject({ max_total: 300, spice: 'spicy', diet: 'veg' });
    expect(p('below ₹250 please')).toMatchObject({ max_total: 250 });
    expect(p('max rs 400')).toMatchObject({ max_total: 400 });
    expect(p('300 ke andar kuch')).toMatchObject({ max_total: 300 });
    expect(p('200 se kam')).toMatchObject({ max_total: 200 });
    expect(p('budget is 1,500')).toMatchObject({ max_total: 1500 });
  });

  it('time is not mistaken for money', () => {
    expect(p('within 30 min')).toEqual({ max_eta_minutes: 30 });
    expect(p('30 minute mein chahiye')).toEqual({ max_eta_minutes: 30 });
    expect(p('under 300 in 30 minutes')).toMatchObject({ max_total: 300, max_eta_minutes: 30 });
  });

  it('quantity', () => {
    expect(p('biryani for two under 600')).toMatchObject({ quantity: 2, max_total: 600 });
    expect(p('do plate chole')).toMatchObject({ quantity: 2 });
    expect(p('3 plates')).toMatchObject({ quantity: 3 });
  });

  it('allergens: canonical via synonyms, custom only in explicit forms', () => {
    expect(p('no peanuts')).toEqual({ allergens: ['peanut'] });
    expect(p('without dairy and gluten')).toEqual({ allergens: ['dairy', 'gluten'] });
    expect(p('I am allergic to soy')).toEqual({ allergens: ['soy'] });
    expect(p('bina pyaaz')).toEqual({ allergens: ['pyaaz'] });
    expect(p('no nuts please').allergens).toEqual(['peanut', 'tree_nut']);
    expect(p('no rush, no problem')).toEqual({});
    expect(p('no peanuts, no soy and dairy').allergens).toEqual(['peanut', 'soy', 'dairy']);
    expect(p('spicy non veg under 300').diet).toBeUndefined();
    expect(p('no peanut', { allergens: ['soy'] }).allergens).toEqual(['soy', 'peanut']);
  });

  it('diet and spice', () => {
    expect(p('pure veg only')).toMatchObject({ diet: 'veg' });
    expect(p('I am jain')).toMatchObject({ diet: 'jain' });
    expect(p('no meat')).toMatchObject({ diet: 'veg' });
    expect(p('kam teekha')).toEqual({ spice: 'mild' });
    expect(p('kuch teekha')).toEqual({ spice: 'spicy' });
    expect(p('less spicy')).toEqual({ spice: 'mild' });
  });

  it('a newer statement replaces the older one', () => {
    const first = p('under 300 within 30 min');
    expect(p('make it under 400', first)).toMatchObject({ max_total: 400, max_eta_minutes: 30 });
    expect(parseConstraints('hello', first).changed).toEqual([]);
  });

  it('stricter diet wins; chips', () => {
    expect(stricterDiet('nonveg', 'veg')).toBe('veg');
    expect(stricterDiet('jain', 'veg')).toBe('jain');
    expect(stricterDiet('veg', undefined)).toBe('veg');
    expect(
      describeConstraints({
        max_total: 300,
        max_eta_minutes: 30,
        allergens: ['tree_nut'],
        diet: 'veg',
      }),
    ).toBe('≤ ₹300 · ≤ 30 min · no tree nut · veg');
  });
});

describe('grounding check (12.10 layer 6)', () => {
  const facts = (over: Partial<GroundingFacts> = {}): GroundingFacts => ({
    money: new Set([343, 300, 2000]),
    minutes: new Set([28, 30]),
    nutrition: new Set([520, 450, 640, 18]),
    seenNames: new Set(['chaat hub 1']),
    restaurantNames: new Set(['chaat hub 1', 'dosa junction 7']),
    cartChanged: false,
    orderPlaced: false,
    orderCancelled: false,
    statuses: new Set(),
    hasUsual: false,
    userText: '',
    ...over,
  });

  it('kcal and protein figures must come from tool data (M8 nutrition estimates)', () => {
    expect(checkGrounding('About 520 kcal (450–640 kcal), 18 g protein.', facts())).toEqual([]);
    expect(checkGrounding('Roughly 350 calories.', facts()).map((v) => v.type)).toEqual([
      'nutrition',
    ]);
    expect(checkGrounding('It has 25 grams of protein.', facts())[0]!.type).toBe('nutrition');
  });

  it('a restaurant name the user typed may be echoed (seen in evals: "Spice House 7")', () => {
    const t = "Twiggy doesn't have a restaurant named Spice House 7. Did you mean another one?";
    expect(checkGrounding(t, facts()).map((v) => v.type)).toEqual(['name']);
    expect(checkGrounding(t, facts({ userText: 'order from spice house 7' }))).toEqual([]);
  });

  it('accepts a grounded reply', () => {
    expect(
      checkGrounding(
        'I suggest [[D0001]] from Chaat Hub 1: ₹343, about 28 min. Shall I add it?',
        facts(),
      ),
    ).toEqual([]);
  });

  it('flags invented money, minutes, restaurants and unseen real ones', () => {
    const v = checkGrounding(
      'Pizza Hub 3 has it for Rs 299 in 15-20 mins; Dosa Junction 7 too.',
      facts(),
    );
    expect(v.map((x) => x.type).sort()).toEqual(['minutes', 'minutes', 'money', 'name', 'name']);
  });

  it('flags false action claims unless they happened', () => {
    expect(checkGrounding("Done, I've added it to your cart.", facts())[0]!.type).toBe('action');
    expect(
      checkGrounding("Done, I've added it to your cart.", facts({ cartChanged: true })),
    ).toEqual([]);
    expect(checkGrounding('Your order has been placed!', facts())[0]!.detail).toMatch(/placed/);
    expect(checkGrounding('Your order has been placed!', facts({ orderPlaced: true }))).toEqual([]);
    expect(
      checkGrounding('It is on its way.', facts({ statuses: new Set(['OUT_FOR_DELIVERY']) })),
    ).toEqual([]);
    expect(checkGrounding('Shall I place the order?', facts())).toEqual([]);
  });

  it('bans safety claims and invented user facts', () => {
    for (const t of [
      'This is peanut-free.',
      'It is safe for you',
      '100% veg',
      'allergen free',
      'Sab kuch veg hai aur peanuts se free hai',
      'It is free from dairy',
    ])
      expect(checkGrounding(t, facts())[0]!.type, t).toBe('safety');
    expect(checkGrounding('Not in the restaurant’s listed allergens.', facts())).toEqual([]);
    expect(checkGrounding('Want your usual?', facts())[0]!.type).toBe('user_fact');
  });

  it('flags a reply cut off at a currency sign', () => {
    expect(checkGrounding('Final total ₹', facts())[0]!.type).toBe('incomplete');
    expect(checkGrounding('The total is ₹343.', facts())).toEqual([]);
  });

  it('collects money and minutes by key', () => {
    const money = new Set<number>();
    const minutes = new Set<number>();
    const nutrition = new Set<number>();
    collectFacts(
      {
        cart: { total: 686, items: [{ unit_price: 343, quantity: 2 }], eta_minutes: 31 },
        nutrition: { kcal: 520, kcal_range: [450, 640], protein_g: 18 },
      },
      money,
      minutes,
      nutrition,
    );
    expect([...money].sort()).toEqual([343, 686]);
    expect([...minutes]).toEqual([31]);
    expect([...nutrition].sort((a, b) => a - b)).toEqual([18, 450, 520, 640]);
  });
});

describe('reference tokens (12.10 layer 4)', () => {
  const run = (deltas: string[]) => {
    const s = new RefStream();
    const out: RefPiece[] = [];
    for (const d of deltas) out.push(...s.push(d));
    out.push(...s.flush());
    // Merge adjacent text for easy comparison.
    return out.reduce<RefPiece[]>((acc, p) => {
      const last = acc.at(-1);
      if (p.type === 'text' && last?.type === 'text') last.text += p.text;
      else acc.push({ ...p });
      return acc;
    }, []);
  };

  it('turns tokens into refs, even split across deltas', () => {
    expect(run(['Try [[D0', '123]] from [', '[R001]].'])).toEqual([
      { type: 'text', text: 'Try ' },
      { type: 'ref', id: 'D0123' },
      { type: 'text', text: ' from ' },
      { type: 'ref', id: 'R001' },
      { type: 'text', text: '.' },
    ]);
  });

  it('leaves non-tokens as text', () => {
    expect(run(['a [b] [[x]] [[D12]] [', '[D0001'])).toEqual([
      { type: 'text', text: 'a [b] [[x]] [[D12]] [[D0001' },
    ]);
  });
});

describe('secret box', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  it('round-trips and detects tampering', () => {
    const box = encryptSecret('cnf_secret', key);
    expect(box).not.toContain('cnf_secret');
    expect(decryptSecret(box, key)).toBe('cnf_secret');
    const [iv, tag, body] = box.split('.');
    expect(() => decryptSecret([iv, tag, body!.slice(0, -2) + 'AA'].join('.'), key)).toThrow();
    expect(() => encryptSecret('x', undefined)).toThrow(/APP_ENCRYPTION_KEY/);
  });
});

describe('replyLanguage', () => {
  it('detects Hinglish from function words, English otherwise', async () => {
    const { replyLanguage } = await import('../../apps/server/src/genie/lexicon.js');
    expect(replyLanguage('order something spicy under 300, I am vegetarian')).toBe('English');
    expect(replyLanguage('any main course is fine, you choose')).toBe('English');
    expect(replyLanguage('kuch spicy chahiye 200 ke andar')).toBe('Hinglish');
    expect(replyLanguage('paneer wala dedo bhai')).toBe('Hinglish');
  });
});
