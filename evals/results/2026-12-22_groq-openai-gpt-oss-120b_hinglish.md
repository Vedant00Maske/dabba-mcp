# Eval run — groq:openai/gpt-oss-120b

| | |
|---|---|
| date | 2026-12-22T21:26:22.522Z |
| model | groq:openai/gpt-oss-120b |
| fallback | none |
| git | 6edae1d-dirty |
| dataset_sha256 | eb09704676df |
| enrichment | redirects.v1 (no dish_facts yet) |
| prompt_sha256 | 2ca0dc5083d9 |
| context_pin | {"hour":13,"weather":"none"} |
| temperature | 0 |
| gap_ms | 4000 |

## Results

| Metric | Value |
|---|---|
| Task success | 0/0 (n/a) |
| Constraint violations (intents) | 0 |
| Hallucination rate (corrected replies) | 0% (0/10) |
| Hallucination suite (18.7) | 0/0 |
| Hinglish cases (17) | 5/5, 0 constraint violations |
| Avg tool calls / intent | 0.0 |
| Avg tool calls / successful order | n/a |
| Wall time per intent p50 / p95 | 46.4 s / 400.4 s |
| First token p50 / p95 | 11.8 s / 44.2 s |
| Tokens in / out | 36755 / 3815 |
| Cost | ₹0 (free tier); paid-equivalent n/a (prices.json not filled) |
| Turns served by fallback | 0% |
| Not graded (provider or runner error) | 1 |

## Per expect key

| Key | Pass |
|---|---|

## Tool latency p95

- search_restaurants: 78 ms
- add_to_cart: 43 ms
- preview_order: 60 ms

## Failures

- **hinglish HG6** — provider_unavailable (quota or outage)
