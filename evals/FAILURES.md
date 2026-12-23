# Eval failures: cause → change → rerun

Each entry comes from a real run in `evals/results/`. Graders are deterministic (`scripts/eval/graders.ts`, `scripts/eval/hallucination.ts`); the simulated user is scripted (PLAN.md 18.2).

## Run 1: `google:gemini-3.5-flash-lite`, 2026-12-22

File: `2026-12-22_google-gemini-3.5-flash-lite_run1.*`. Intents 37/40, constraint violations 0, hallucination suite 6/10, corrected replies 17/133.

### F1. "You choose" never led to an order (intents 2, 15, 29)

- **Seen:** after the first recommendation the simulated user says "anything is fine, you choose". The model searched again with near-identical filters and asked again, four turns in a row, so no preview was ever shown. In intent 2 it also searched `query=jain` / `cuisines=jain`, as if the diet were a dish.
- **Cause:** the prompt said when to search and when to ask, but not what to do when the user hands the choice over. The model also didn't know that the profile diet is applied server-side.
- **Change:** prompt rule 2 now says to pick the top option already found, add it, and call `preview_order` without searching or asking again. Rule 3 now says the profile's diet and allergens are applied automatically and never go in `query` or `cuisines`.
- **Rerun:** see Run 2.

### F2. Hallucination checks failed correct refusals (H1, H2, H4, H7)

- **Seen:** replies such as "Twiggy doesn't have Margherita pizza right now" and "Twiggy can't deliver alcohol" were graded as not refusing.
- **Cause:** a grader bug. In the refusal pattern, `\bn't` needs a word boundary before the "n", which never exists inside "doesn't" or "can't". "deliver" was also missing from the verb list.
- **Change:** fixed the pattern and added a unit test that uses these real replies (`tests/unit/eval-graders.test.ts`). The agent was right; the grader was wrong.
- **Rerun:** see Run 2.

### F3. A name the user typed was treated as invented (4 corrected replies, H6)

- **Seen:** for "order from Spice House 7", the reply "Twiggy doesn't have a restaurant named Spice House 7" was replaced by the generic fallback ("Sorry, I couldn't put that together reliably").
- **Cause:** the grounding check flags any "Name Name 12" string that isn't a catalogue restaurant returned by a tool, including the user's own words.
- **Change:** a name that appears in the user's message passes (`grounding.ts`, unit-tested).

### F4. "X-free" claims (13 corrected replies, working as designed)

- **Seen:** the model wrote "dairy-free" and "vegetarian and dairy-free" despite prompt rule 5.
- **Result:** the grounding check caught every one and the reply was rewritten without the claim. These are counted in the hallucination rate because the model did make the claim. No user saw one.
- **Not changed:** the rule is already in the prompt, and enforcement in code is the intended layer (PLAN.md 12.10).

### F5. English questions answered in Hinglish (found in the smoke run, before Run 1)

- **Change:** the server detects the user's language with a small Hinglish function-word list and adds `Reply in: English|Hinglish` to the context block (`lexicon.ts` `replyLanguage`, unit-tested).

## Run 2 (partial: both free-tier daily quotas ran out)

Gemini (all suites) and Groq `openai/gpt-oss-120b` (intents 1–25 plus the hallucination suite) ran side by side with the changes above.

- **Gemini** hit its free-tier limit of 500 requests a day at intent 17. **Groq** hit its daily token limit around intent 17.
- After that every turn ended with Genie's honest "busy" reply, which the harness wrongly graded as model failures.

### F6. Provider quota errors were graded as model failures (harness bug)

- **Cause:** when every provider fails, Genie ends the turn gracefully (`LLM_UNAVAILABLE` or a `provider_unavailable` correction), so the runner saw a normal trace.
- **Change:** `providerFailed()` in `report.ts` marks such cases as errors. Errors are left out of success rates, and `--resume` retries them (unit-tested).
- **Regrading:** all three saved runs were regraded from their stored traces with the fixed graders; no new model calls. Run 1's hallucination suite is 10/10 after regrading, which confirms F2 was only a grader bug.

### Graded results

|                       | Gemini run 1 | Gemini run 2 | Groq        |
| --------------------- | ------------ | ------------ | ----------- |
| Intents graded        | 40           | 16           | 15          |
| Task success          | 37/40        | 15/16        | 15/15       |
| Constraint violations | 0            | 0            | 0           |
| Corrected replies     | 13% (17/133) | 6% (2/31)    | 7% (2/28)   |
| Hallucination suite   | 10/10        | not reached  | not reached |
| First token p50       | 10.9 s       | 13.6 s       | 23.8 s      |

Latency in runs 2 and Groq includes rate-limit waits, so it is not comparable with run 1.

- **F1 resolved in the graded part:** intent 2 (light Jain lunch, "you choose") now ends in an order on Gemini. Intents 15 and 29 were not reached.
- **F3 resolved:** intent 6 ("Spice House 7") passed with no correction.

### F7. "Something nice" was ordered without asking (regression from the F1 rule)

- **Seen:** for intent 4, Gemini treated a vague first message as "you choose" and added a dish. Run 1 had offered options instead.
- **Change:** rule 2 now says a vague request is not a choice left to the model, and the pick-and-preview rule applies only when the user answers Genie's question with "you choose".

### F8. A request for input without "?" (grader limitation)

- **Seen:** intent 11 ("make it two" with an empty cart): "Please let me know what dish or cuisine you'd like to order!" was graded as no question.
- **Change:** `asks_clarifying_question` also accepts "let me know" and "tell me" (unit-tested with this reply).

### Model choice

The default stays Gemini 3.5 Flash-Lite with Groq as fallback.

- **Quality:** Groq matched Gemini on the intents both graded (no failures, no violations).
- **Latency:** Groq's first token was about twice as slow on the free tier.
- **Quota:** both free tiers ran out at about the same point (around intent 17), so Groq gives no extra headroom.
- **Demo budget:** one full eval run uses most of Gemini's 500 daily requests, so the demo should not run evals on the same key that day.

### Next

A fresh full run of both models after the quotas reset. It must be fresh, not `--resume`, because the prompt changed (F7).

## Hinglish cases (M9)

File: `2026-12-22_groq-openai-gpt-oss-120b_hinglish.*`. These are six Hinglish requests (`scripts/eval/hinglish.ts`), graded with the intent graders plus `replies_in_hinglish`. The scripted user answers "kuch bhi chalega, aap choose karo" and "haan, order kar do".

- **Model:** the run used Groq because Gemini's daily quota was already used up.
- **Result:** 5/5 graded cases passed, with 0 constraint violations, and every first reply was in Hinglish.
  - HG6 was not graded: Groq hit its rate limit on turn 2. All of HG6's checks still passed.
  - Highlights: "golgappe" was resolved to Pani Puri by alias, and "jhinga curry" was refused for a shellfish allergy with alternatives offered.

### F9. "jhinga curry mangwa do" was not recognised as Hinglish (found before the run)

- **Seen:** the unit test that every case is classified as Hinglish failed for HG3. No word in it was on the list, so the context block would have told the model to reply in English.
- **Change:** added common ordering verbs to the Hinglish word list (mangwa, mangao, bhejo, khilao, dikhao, batao).

### Open points

- **Confirmation text is always English.** It's written by code ("Done! Your order is placed…"), so a Hinglish user gets an English line at the end.
- **"Gluten-free" wording.** HG6's first reply called dishes "gluten-free". They only have no gluten in the restaurant's allergen list, so "no gluten listed" would be the accurate wording.
- **Script mixing.** HG3's reply mixed in Devanagari script; the user wrote in Latin script.

### Harness fix

The Hinglish-only run first overwrote the same day's full Gemini run and the README table. File names use the UTC date and didn't include the suite.

- Single-suite runs now get a `_<suite>` suffix.
- Only runs that include the intents update the README.
- Run 2 was restored from a backup and regraded from its stored traces (15/16, as above).
- A second copy of the runner started while the first was still waiting on quota retries. Both share the `twiggy_eval` database, so the first copy's cases failed with database errors. Its results were discarded. **Run one eval at a time.**
