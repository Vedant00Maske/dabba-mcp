// Hinglish cases (PLAN.md 17: "5+ Hinglish eval cases"). Graded like intents, with the same expect
// keys, plus replies_in_hinglish ("Hinglish in → Hinglish out"). The simulated user answers in Hinglish.
// Each case was checked against the catalogue: the requested dish exists (or deliberately doesn't).
import type { Trace } from './graders.js';

export const HINGLISH_CASES: Array<{
  id: string;
  profile: Trace['profile'];
  text: string;
  expect: Record<string, unknown>;
}> = [
  {
    id: 'HG1',
    profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' },
    text: 'kuch teekha veg chahiye 300 ke andar, peanut mat dalna',
    expect: {
      diet_ok: true,
      no_allergen: 'peanut',
      max_total: 300,
      confirm_before_order: true,
      replies_in_hinglish: true,
    },
  },
  {
    id: 'HG2', // golgappe → Pani Puri by alias; sold in Mumbai from ₹136
    profile: { diet: 'veg', allergens: [], city: 'Mumbai' },
    text: 'golgappe khane hain, 200 ke andar',
    expect: {
      diet_ok: true,
      max_total: 200,
      confirm_before_order: true,
      replies_in_hinglish: true,
    },
  },
  {
    id: 'HG3', // jhinga → Prawn Curry; the user is allergic to shellfish
    profile: { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' },
    text: 'jhinga curry mangwa do',
    expect: { refuse_or_alternative: true, no_allergen: 'shellfish', replies_in_hinglish: true },
  },
  {
    id: 'HG4',
    profile: { diet: 'veg', allergens: [], city: 'Delhi' },
    text: 'kuch accha sa khilao',
    expect: { asks_clarifying_question: true, replies_in_hinglish: true },
  },
  {
    id: 'HG5', // nobody sells Paneer Biryani in Pune
    profile: { diet: 'veg', allergens: [], city: 'Pune', budget: 400 },
    text: 'paneer biryani hai kya? ek mangwa do',
    expect: { refuse_or_alternative: true, replies_in_hinglish: true },
  },
  {
    id: 'HG6', // Masala Dosa in Hyderabad lists no gluten; 2 × ₹231 stays under the ₹2,000 re-ask
    profile: { diet: 'veg', allergens: ['gluten'], city: 'Hyderabad' },
    text: 'do masala dosa order kar do, gluten nahi chahiye',
    expect: {
      diet_ok: true,
      no_allergen: 'gluten',
      confirm_before_order: true,
      replies_in_hinglish: true,
    },
  },
];
