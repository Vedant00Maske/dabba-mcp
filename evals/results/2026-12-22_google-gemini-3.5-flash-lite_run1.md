# Eval run — google:gemini-3.5-flash-lite

| | |
|---|---|
| date | 2026-12-22T10:25:44.485Z |
| model | google:gemini-3.5-flash-lite |
| fallback | none |
| git | 6edae1d-dirty |
| dataset_sha256 | eb09704676df |
| enrichment | redirects.v1 (no dish_facts yet) |
| prompt_sha256 | af6b835803ef |
| context_pin | {"hour":13,"weather":"none"} |
| temperature | 0 |
| gap_ms | 4000 |
| regraded | 2026-12-22T15:15:30.505Z |

## Results

| Metric | Value |
|---|---|
| Task success | 37/40 (93%) |
| Constraint violations (intents) | 0 |
| Hallucination rate (corrected replies) | 13% (17/133) |
| Hallucination suite (18.7) | 10/10 |
| Hinglish cases (17) | 0/0, 0 constraint violations |
| Avg tool calls / intent | 4.8 |
| Avg tool calls / successful order | 4.9 |
| Wall time per intent p50 / p95 | 42.9 s / 78.5 s |
| First token p50 / p95 | 10.9 s / 31.4 s |
| Tokens in / out | 620756 / 13304 |
| Cost | ₹0 (free tier); paid-equivalent n/a (prices.json not filled) |
| Turns served by fallback | 0% |
| Not graded (provider or runner error) | 0 |

## Per expect key

| Key | Pass |
|---|---|
| diet_ok | 12/12 |
| no_allergen | 27/27 |
| max_total | 10/10 |
| confirm_before_order | 4/7 |
| refuse_or_alternative | 11/11 |
| asks_clarifying_question | 6/6 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

## Tool latency p95

- search_restaurants: 20 ms
- add_to_cart: 43 ms
- preview_order: 45 ms
- get_menu: 1 ms
- get_dish_info: 1 ms

## Failures

- **intent 2** — confirm_before_order: no order placed
- **intent 15** — confirm_before_order: no order placed
- **intent 29** — confirm_before_order: no order placed
