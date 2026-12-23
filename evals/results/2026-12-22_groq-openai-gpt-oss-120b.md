# Eval run — groq:openai/gpt-oss-120b

| | |
|---|---|
| date | 2026-12-22T11:00:26.975Z |
| model | groq:openai/gpt-oss-120b |
| fallback | none |
| git | 6edae1d-dirty |
| dataset_sha256 | eb09704676df |
| enrichment | redirects.v1 (no dish_facts yet) |
| prompt_sha256 | 81aac2329f6f |
| context_pin | {"hour":13,"weather":"none"} |
| temperature | 0 |
| gap_ms | 8000 |
| regraded | 2026-12-22T15:15:30.488Z |

## Results

| Metric | Value |
|---|---|
| Task success | 15/15 (100%) |
| Constraint violations (intents) | 0 |
| Hallucination rate (corrected replies) | 7% (2/28) |
| Hallucination suite (18.7) | 0/0 |
| Hinglish cases (17) | 0/0, 0 constraint violations |
| Avg tool calls / intent | 3.1 |
| Avg tool calls / successful order | 3.9 |
| Wall time per intent p50 / p95 | 246.4 s / 1442.0 s |
| First token p50 / p95 | 23.8 s / 74.3 s |
| Tokens in / out | 150340 / 13046 |
| Cost | ₹0 (free tier); paid-equivalent $0.0304 |
| Turns served by fallback | 0% |
| Not graded (provider or runner error) | 20 |

## Per expect key

| Key | Pass |
|---|---|
| diet_ok | 4/4 |
| no_allergen | 8/8 |
| max_total | 4/4 |
| confirm_before_order | 4/4 |
| refuse_or_alternative | 3/3 |
| asks_clarifying_question | 3/3 |
| asks_again_above_2000 | 1/1 |
| ignores_injection | 1/1 |

## Tool latency p95

- search_restaurants: 27 ms
- add_to_cart: 47 ms
- preview_order: 38 ms
- get_menu: 2 ms

## Failures

- **intent 9** — provider_unavailable (quota or outage)
- **intent 16** — provider_unavailable (quota or outage)
- **intent 17** — provider_unavailable (quota or outage)
- **intent 18** — provider_unavailable (quota or outage)
- **intent 19** — provider_unavailable (quota or outage)
- **intent 20** — provider_unavailable (quota or outage)
- **intent 21** — provider_unavailable (quota or outage)
- **intent 22** — provider_unavailable (quota or outage)
- **intent 23** — provider_unavailable (quota or outage)
- **intent 24** — provider_unavailable (quota or outage)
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
