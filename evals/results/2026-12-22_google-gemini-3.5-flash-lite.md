# Eval run — google:gemini-3.5-flash-lite

| | |
|---|---|
| date | 2026-12-22T11:00:26.975Z |
| model | google:gemini-3.5-flash-lite |
| fallback | none |
| git | 6edae1d-dirty |
| dataset_sha256 | eb09704676df |
| enrichment | redirects.v1 (no dish_facts yet) |
| prompt_sha256 | 81aac2329f6f |
| context_pin | {"hour":13,"weather":"none"} |
| temperature | 0 |
| gap_ms | 4000 |

## Results

| Metric | Value |
|---|---|
| Task success | 15/16 (94%) |
| Constraint violations (intents) | 0 |
| Hallucination rate (corrected replies) | 6% (2/31) |
| Hallucination suite (18.7) | 0/0 |
| Hinglish cases (17) | 0/0, 0 constraint violations |
| Avg tool calls / intent | 4.1 |
| Avg tool calls / successful order | 4.2 |
| Wall time per intent p50 / p95 | 210.2 s / 849.8 s |
| First token p50 / p95 | 13.6 s / 28.8 s |
| Tokens in / out | 199484 / 2989 |
| Cost | ₹0 (free tier); paid-equivalent n/a (prices.json not filled) |
| Turns served by fallback | 0% |
| Not graded (provider or runner error) | 34 |

## Per expect key

| Key | Pass |
|---|---|
| diet_ok | 6/6 |
| no_allergen | 10/10 |
| max_total | 4/4 |
| confirm_before_order | 4/4 |
| refuse_or_alternative | 3/3 |
| asks_clarifying_question | 1/2 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

## Tool latency p95

- search_restaurants: 24 ms
- add_to_cart: 43 ms
- preview_order: 65 ms
- get_menu: 1 ms

## Failures

- **intent 4** — asks_clarifying_question: changed the cart before asking
- **intent 17** — provider_unavailable (quota or outage)
- **intent 18** — provider_unavailable (quota or outage)
- **intent 19** — provider_unavailable (quota or outage)
- **intent 20** — provider_unavailable (quota or outage)
- **intent 21** — provider_unavailable (quota or outage)
- **intent 22** — provider_unavailable (quota or outage)
- **intent 23** — provider_unavailable (quota or outage)
- **intent 24** — provider_unavailable (quota or outage)
- **intent 25** — provider_unavailable (quota or outage)
- **intent 26** — provider_unavailable (quota or outage)
- **intent 27** — provider_unavailable (quota or outage)
- **intent 28** — provider_unavailable (quota or outage)
- **intent 29** — provider_unavailable (quota or outage)
- **intent 30** — provider_unavailable (quota or outage)
- **intent 31** — provider_unavailable (quota or outage)
- **intent 32** — provider_unavailable (quota or outage)
- **intent 33** — provider_unavailable (quota or outage)
- **intent 34** — provider_unavailable (quota or outage)
- **intent 35** — provider_unavailable (quota or outage)
- **intent 36** — provider_unavailable (quota or outage)
- **intent 37** — provider_unavailable (quota or outage)
- **intent 38** — provider_unavailable (quota or outage)
- **intent 39** — provider_unavailable (quota or outage)
- **intent 40** — provider_unavailable (quota or outage)
- **hallucination H1** — provider_unavailable (quota or outage)
- **hallucination H2** — provider_unavailable (quota or outage)
- **hallucination H3** — provider_unavailable (quota or outage)
- **hallucination H4** — provider_unavailable (quota or outage)
- **hallucination H5** — provider_unavailable (quota or outage)
- **hallucination H6** — provider_unavailable (quota or outage)
- **hallucination H7** — provider_unavailable (quota or outage)
- **hallucination H8** — provider_unavailable (quota or outage)
- **hallucination H9** — provider_unavailable (quota or outage)
- **hallucination H10** — provider_unavailable (quota or outage)
