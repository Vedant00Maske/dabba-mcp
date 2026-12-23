# Architecture

Twiggy Genie is one Fastify app with three entry points that share the same services:

- **REST** (`/api/*`) for the web app, authenticated by a short-lived JWT in a cookie plus a rotating refresh token.
- **MCP** (`/mcp`), a stateless Streamable HTTP server with 13 tools for external agents (Claude, Cursor, MCP Inspector, graders), authenticated by a bearer token. Inputs are strict Zod schemas; outputs declare JSON Schemas that clients validate.
- **Genie** (`/api/chat`), a web agent that streams its reply over SSE and calls the same 13 tools in process.

This file describes what is built. [FEATURES.md](FEATURES.md) walks through each feature with examples. The design notes (PLAN.md) are not published; section numbers such as "PLAN 9.12" in code comments refer to them.

## Overview

```
 Browser (React SPA)                        External MCP clients
   │ cookies                                   │ Authorization: Bearer tw_…
   ▼                                           ▼
┌──────────────────────── Fastify app (apps/server) ────────────────────────┐
│ HTTP adapters   http/*-routes.ts (REST)   mcp/server.ts (/mcp)             │
│                 http/chat-routes.ts (/api/chat, SSE)                       │
│ Genie           genie/: router + lexicon · constraint ledger · agent loop  │
│                 confirmation check · seen-ID rule · reference tokens       │
│                 grounding check · context block · model fallback           │
│ Tools           mcp/tools.ts: 13 tools, Zod in / JSON out ◄── Genie exec.  │
│ Services        modules/: auth · profile · catalogue · safety · search     │
│                 cart · checkout · orders · eta · context · audit · limits  │
│ In memory       catalogue snapshot + open/available overlay, token cache,  │
│                 weather cache                                              │
└───────────────────────────────────┬────────────────────────────────────────┘
                                    ▼
                 Postgres (17 in Docker locally; Neon in production)
   users, sessions, refresh tokens, carts, confirmations, orders, audit,
   conversations, rate limits, catalogue tables (source of truth)

 Offline: data/raw → normalise → enrichment (data/enrichment) → snapshot + seed
 Outbound at runtime: LLM providers (Genie only), Open-Meteo weather (cached)
```

## Repository layout

| Path                      | What it holds                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `apps/server/src/http`    | REST routes; parse input, call a service, shape output                                                 |
| `apps/server/src/mcp`     | The 13 tools (`tools.ts`), their output schemas (`output-schemas.ts`) and the MCP server (`server.ts`) |
| `apps/server/src/genie`   | The agent: turn pipeline, prompt, constraint ledger, grounding check                                   |
| `apps/server/src/modules` | Services; all business rules live here                                                                 |
| `apps/web`                | React 19 + Vite + Tailwind SPA (chat, cart, tracker, settings)                                         |
| `packages/db`             | Drizzle schema, migrations, database client                                                            |
| `packages/shared`         | Types and normalisation shared by the server, scripts and tests                                        |
| `scripts`                 | Data verification, catalogue build, seed, enrichment, evals                                            |
| `data/raw`                | The supplied dataset, checked against `SHA256SUMS`                                                     |
| `data/enrichment`         | Curated dish facts, redirects, sources and photos                                                      |
| `tests`                   | Vitest unit and integration projects                                                                   |

## Layering rules

1. **Adapters stay thin.** REST routes, MCP tools and the Genie executor validate input, call a service and shape output. No business rules in them.
2. **One implementation per rule.** REST and MCP call the same service functions, and every safety decision comes from `modules/safety/evaluate.ts`. Search, menu, cart, preview and place all go through it.
3. **Identity comes from auth.** No tool or route accepts `user_id`, an address or a price.
4. **Checkout re-reads Postgres** inside a transaction. The in-memory catalogue only serves search and menus.

## Data pipeline

1. `pnpm data:verify` checks the raw files against their hashes and the expected shape.
2. **Normalisation** (`scripts/lib/catalogue.ts`) parses hours, sizes, allergens and diet flags. It strips prompt-injection text from restaurant descriptions; the 8 flagged rows keep their raw text in the database only.
3. **Enrichment** is offline and reviewed by a person:
   - `pnpm enrich:fetch` downloads USDA FNDDS, UK CoFID, Wikipedia extracts and freely licensed Wikimedia Commons photos into a git-ignored cache.
   - `pnpm enrich:build` combines them with hand-written curation (`scripts/enrich/curation.ts`) into `dish_facts.v1.json`, plus `REVIEW.md` and `SOURCES.md`.
   - Every value cites its source. A safety claim whose evidence can't be found in the cited article is downgraded and never warns.
4. `pnpm catalogue:build` writes the snapshot bundled with the server (`apps/server/generated`). The seed writes the same data to Postgres, and `app_meta.catalogue_version` must match the snapshot's version (`/api/readyz` checks this).

## Request flows

- **Search** (`search_restaurants`, `GET /api/search`):
  1. Resolve the query: ids, restaurant names, dish names and aliases (Hinglish such as _golgappe_ or _jhinga_), cuisines, close spellings, words inside dish names (_paneer_, _chicken_: every family that has them), redirects for dishes Twiggy doesn't sell, and attribute words.
  2. Apply hard filters: diet, allergens, budget, ETA, rating, spice, tags. Each dish removed is counted in `hidden`.
  3. Rank the rest: quality, spice match, ETA, price fit, value against the city median, and a small time-of-day and weather weight. Dishes with a warning are pushed down.
  4. On a warm instance this uses no database queries.
- **Add to cart:** in-memory dish lookup, `evaluateDish`, then one transaction that locks the cart, writes the item and bumps `version`.
  - A high-confidence warning (for example "may contain tree nuts") needs an acknowledgement: a modal on the web, a second call with `acknowledge_warnings` over MCP.
- **Preview and place:** `preview_order` re-checks every line and issues a confirmation id. The id is stored only as a hash and is tied to the user, cart version and total. It expires after 10 minutes.
  - `place_order` uses the id once, inside the transaction that creates the order. A total above ₹2,000 needs a second confirmation with `acknowledged_total`. Replaying the id returns the same order.
- **Order lifecycle:** status changes are scheduled when the order is placed (`advanceOrder`). They're applied by an opportunistic sweep on requests, plus a daily cron as backstop. Clients follow them on `/api/events` (SSE): the order card in the chat and the Orders page update live.

## Genie turn

`genie/turn.ts`, one turn at a time per conversation (a Postgres lease):

1. **Router.** Button actions and pure yes/no messages are handled in code by the lexicon (English and Hinglish, `genie/lexicon.ts`), with no LLM call. That covers yes/haan, confirm and cancel on a preview, and warning decisions.
2. **Constraint ledger.** Code parses budget, quantity, ETA, allergens, diet and spice from every user message (`genie/constraints.ts`). These are applied to every tool call, so the model can't drop them.
3. **Context block.** About 150 tokens built by code: profile, time and weather, cart, constraints, pending preview, last order, usual order, reply language.
4. **Agent loop.** Gemini is the primary model and Groq the fallback, through the AI SDK. The model calls tools through the executor (`genie/executor.ts`), which:
   - rejects ids no tool has returned in this conversation (the seen-ID rule);
   - never shows the model a confirmation id. Genie places an order only on a later turn, after a preview, when the user's message is a yes.
5. **Reference tokens.** The model writes `[[D0123]]`. The app renders the name, price, photo and calorie estimate from server data, not from model text.
6. **Grounding check.** It compares the reply with tool results: prices, times, calories, protein, names, safety claims and claimed actions. On any mismatch it sends a corrected reply (`message.correction`).

Design note **D22** said Genie would reach the tools through an in-memory MCP transport. Instead, the executor calls `runTool` directly, the same function `/mcp` uses after decoding a request. That keeps one tool implementation with less overhead.

## Preference memory (G2)

- `modules/orders/usual.ts` works out the usual order on demand from the user's own orders in the last 90 days, skipping cancelled ones. The usual is the most frequent identical set of restaurant, dishes and quantities ordered at least twice; otherwise it is the most recent order.
- Genie's context block names it with its `order_id`, and the model reorders it with the `reorder` tool, which re-checks every item against the current profile and menu. Its dish and restaurant ids count as seen, and the grounding check allows "your usual" only when the context block named one.
- `GET /api/context` puts a "Your usual from X?" greeting chip first once an order has repeated.
- **Settings → Memory** turns it off: no usual order in the context block, and no chip.

## Bonus features

- **Hinglish:**
  - dish name aliases in search;
  - Hinglish yes/no words in the router;
  - a Hinglish reply-language hint in the context block;
  - 6 Hinglish eval cases (`scripts/eval/hinglish.ts`).
- **Time of day and weather** (`modules/context/context.ts`):
  - India-time meal buckets, plus Open-Meteo current weather for each city centre.
  - Weather is cached for 30 minutes per city; a failed fetch is cached for 5 minutes.
  - It feeds the ranking's small `context` weight, Genie's context block, and the greeting chips (`GET /api/context`).
  - It never affects ETA or hard filters. Search and Genie turns read the cache only and never wait on the network. `CONTEXT_PIN` fixes the weather for demos and evals.
- **Voice** (`apps/web/src/lib/voice.ts`):
  - The browser's Web Speech API turns speech into text (`en-IN`, or `hi-IN` via a toggle). This works in Chrome and Edge; the mic is hidden where unsupported.
  - Replies can be read aloud with `speechSynthesis`.
  - Spoken text goes through the same chat path, so "haan" still needs a preview on screen.

## Security

- Passwords are hashed with argon2id.
- Access JWTs last 15 minutes. Refresh tokens rotate, and reuse of an old one revokes the session family. Sessions have idle and absolute limits.
- Personal MCP tokens and eval tokens are stored as hashes.
- Rate limits are kept in Postgres, so they hold across serverless instances. Genie has a daily chat quota per user.
- Helmet sets security headers. CORS and Origin checks use allow-lists. Request bodies are capped.
- Logs redact authorisation headers, cookies, tokens, passwords and confirmation ids.
- Injection text in restaurant data never reaches a model: descriptions are cleaned at seed time, and tool results are data, not instructions.

## Evals

`pnpm eval` runs the real turn code headless against a separate `twiggy_eval` database, with a scripted user.

- **Suites:** the 40 supplied intents, the hallucination suite (`scripts/eval/hallucination.ts`) and the Hinglish cases.
- **Grading:** deterministic graders read the recorded trace (`scripts/eval/graders.ts`). Provider quota errors are reported as "not graded", not as failures.
- **Output:** results go to `evals/results/`; the analysis is in `evals/FAILURES.md`.

## Production

- **Live:** https://twiggy-genie-black.vercel.app, with the MCP endpoint at `/mcp`.
- **Hosting:** one Vercel function (`api/server.js`, region `sin1`) serves REST, `/mcp` and SSE, and the SPA is static. Neon Postgres runs in Singapore.
- **Deploys:** a push to `main` runs CI (`.github/workflows/ci.yml`). Vercel's Git integration builds production; the `migrate-production` job migrates Neon and re-seeds it, so the database's catalogue version matches the snapshot the function bundles.
- **Scheduled work:** a daily Vercel cron (`/api/cron/daily`) runs retention and a full order sweep.

## Not built yet, or different from PLAN

- **Preference memory (G2)** covers only the usual order. Favourite restaurants and dishes, typical spice and spend, the `user_preferences` table and the preferences REST endpoints (PLAN 9.12) aren't built, and `get_profile` doesn't return preferences.
- **Group ordering (P2)** is not built.
- **MCP output schemas** are typed for the 8 tools in the brief. `get_dish_info`, `get_profile`, `update_cart_item`, `clear_cart` and `reorder` declare only the shared `{ ok, status, error }` envelope.
- **Weather fetch timeout** is 2.5 s, not the planned 1 s. A cold TLS connection to Open-Meteo measured about 1.3 s; only `GET /api/context` waits for it.
- **Nutrition in search results** appears only for nutrition requests (light, high protein, calorie or protein limits). Including it everywhere broke the 4 KB payload budget. `get_dish_info` always has it.
