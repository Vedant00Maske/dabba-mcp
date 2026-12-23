# Twiggy Genie

A food-ordering backend with a remote MCP server (`/mcp`) and Genie, a web agent that orders for you while checking every dish against your diet and allergies.

- **REST API** for the web app: auth, profile, search, menus, cart, checkout, orders, live tracking.
- **MCP server** with 13 tools, so any MCP client (Claude, Cursor, MCP Inspector) can search and order safely.
- **Genie**, a chat agent with confirmation enforced in code, constraints that persist across turns, a grounding check on every reply, Hinglish, voice, and time-of-day and weather suggestions.

**Live URL:** https://twiggy-genie-black.vercel.app (MCP endpoint: `https://twiggy-genie-black.vercel.app/mcp`)

**Docs:**

- [FEATURES.md](FEATURES.md): every feature, with prompts to try and how it works.
- [ARCHITECTURE.md](ARCHITECTURE.md): how the system is built.
- [evals/FAILURES.md](evals/FAILURES.md): eval failures and what we changed.

## Run locally

Needs Node 22+, pnpm 10 and Docker.

```sh
pnpm install
docker compose up -d          # Postgres 17 on port 5433
cp .env.example .env          # then fill in the values below
pnpm db:migrate && pnpm db:seed
pnpm dev                      # API on http://localhost:3000
pnpm dev:web                  # web app on http://localhost:5173
```

| Variable                       | Needed for | Notes                                                                                     |
| ------------------------------ | ---------- | ----------------------------------------------------------------------------------------- |
| `DATABASE_URL`                 | everything | The example value matches `docker-compose.yml`                                            |
| `AUTH_JWT_SECRETS`             | auth       | `kid:secret` pairs, each secret ≥ 32 random characters                                    |
| `APP_ENCRYPTION_KEY`           | Genie      | 32 random bytes, base64 (command in `.env.example`)                                       |
| `LLM_PRIMARY`, `LLM_FALLBACK`  | Genie      | The models Genie uses, as `provider:model-id` (see "Bring your own model" below)          |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Genie      | Key for the `google` provider                                                             |
| `GROQ_API_KEY`                 | Genie      | Key for the `groq` provider                                                               |
| `CONTEXT_PIN`                  | optional   | `none`, `clear`, `rain`, `hot` or `cold`: fixes the weather instead of calling Open-Meteo |
| `ENFORCE_OPEN_HOURS`           | optional   | Default `false`: opening hours are shown but don't block orders                           |

Without the LLM keys everything except Genie works, including the MCP server.

## Get a test token

Graders and scripts can create a throwaway user with a profile and get a bearer token in one call:

```sh
curl -s -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"tw_eval_…"}
```

- `diet`: one of `veg`, `jain`, `eggetarian`, `nonveg`.
- `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune; aliases such as "bangalore" are accepted.
- `allergens`: optional. Synonyms are normalised ("kaju" → tree nut, "maida" → gluten).
- `budget`: optional, in rupees; default 500.

Tokens expire after 24 hours, and the endpoint allows 60 calls an hour per IP. Signed-in users can create personal tokens under **Settings → Connect**.

## Connect an MCP client

The server speaks Streamable HTTP at `/mcp` with `Authorization: Bearer <token>`.

- **MCP Inspector:** transport "Streamable HTTP", URL `http://localhost:3000/mcp`, header `Authorization: Bearer <token>`.
- **Cursor** (`mcp.json`):
  ```json
  {
    "mcpServers": {
      "twiggy": {
        "url": "http://localhost:3000/mcp",
        "headers": { "Authorization": "Bearer <token>" }
      }
    }
  }
  ```
- **Claude Desktop:** its connector screen expects OAuth, so use a bridge:
  `npx mcp-remote http://localhost:3000/mcp --header "Authorization: Bearer <token>"`.

**Tools:**

- Browse: `search_restaurants`, `get_menu`, `get_dish_info`, `get_profile`.
- Cart: `add_to_cart`, `view_cart`, `update_cart_item`, `clear_cart`.
- Checkout: `preview_order`, `place_order`.
- Orders: `track_order`, `cancel_order`, `reorder`.

How ordering works:

- Ordering always takes two steps. `preview_order` returns a confirmation id; `place_order` needs that id and refuses anything else.
- Orders above ₹2,000 also need `acknowledged_total`.
- Dishes that break your diet or allergies are never returned or added.
- Dishes with a high-confidence warning need `acknowledge_warnings`.

`pnpm mcp:smoke` runs an MCP client through a full order against a running server.

## Delivery ETA

ETAs are estimates: straight-line distance × a road factor, not a routing service.

```
distance_km = haversine(user pin, or the city centre for users without one, → restaurant)
travel_min  = distance_km × ROAD_FACTOR (1.3) / city average speed (km/h) × 60
dish_eta    = prep_minutes + travel_min
cart_eta    = max(prep_minutes of cart items) + travel_min   (the kitchen cooks in parallel)
```

All values are rounded up to whole minutes. Average speeds per city are in the `cities` table; `ROAD_FACTOR` is an environment variable.

## Genie

- **Asks before ordering.** Genie shows a preview card. It places the order only after a yes on a later turn: "yes", "haan", "order kar do", or the button. This check is in code, not in the prompt.
- **Keeps your limits.** Budget, quantity, time, allergies, diet and spice you mention are parsed by code, shown as chips under the input, and applied to every search.
- **Doesn't invent facts.** Dishes and restaurants are rendered from server data. A grounding check corrects any price, time, calorie figure, name or safety claim that no tool returned.
- **Remembers your usual.** Once you've placed the same order twice, Genie and the greeting chips offer it again ("Your usual from Chaat Hub 1?"). Reordering re-checks every item against your profile and the menu. **Settings → Memory** turns this off.
- **Hinglish.** "kuch teekha veg chahiye 300 ke andar" works. Dish aliases such as golgappe, puchka, chhole and jhinga are understood, and Genie replies in Hinglish when you write in it.
- **Voice.** In Chrome and Edge, 🎤 turns speech into a message. The language button switches between English (India) and Hindi recognition, and 🔈 reads replies aloud. Speech recognition runs on the browser maker's service.
- **Suggestions.** The greeting chips follow the time of day and the weather in your city ("Raining in Pune — something hot?").
- **Understands plain words.** "paneer", "something with chicken" and "spicy prawns" find every matching dish. Dishes Twiggy doesn't sell ("pizza") get a clear "not on Twiggy" and the nearest alternatives.
- **Dish facts and calories.** Usual ingredients, "may contain" warnings and calorie estimates are derived from public food databases, so "something light", "high protein" or "how many calories?" get grounded answers ("about 760 kcal (690–830)"). [FEATURES.md](FEATURES.md#6-dish-facts-and-nutrition-estimates) shows how the estimates are derived.

### Bring your own model

Genie isn't tied to one model. Any model with tool calling from a supported provider (`google` or `groq`) works:

```sh
LLM_PRIMARY=google:<model-id>     # used for every turn
LLM_FALLBACK=groq:<model-id>      # takes over for a turn if the primary fails or is rate-limited
```

Every safety rule is enforced in code, so a different model changes the wording, not what can be ordered. Run `pnpm eval --model <provider>:<model-id>` to score a model before switching.

## Checks

```sh
pnpm lint && pnpm typecheck && pnpm test   # unit + integration (uses the twiggy_test database)
pnpm format:check
pnpm mcp:smoke                             # MCP client against a running server
pnpm eval --suite all                      # agent evals against a separate twiggy_eval database
```

`pnpm eval` options:

- `--suite intents|hallucination|hinglish|all`
- `--intents 1-40`
- `--model <provider>:<model-id>`
- `--resume`

## Eval results

The agent is scored with deterministic graders and a scripted user on:

- the 40 supplied intents;
- a 10-case hallucination suite;
- 6 Hinglish cases.

Each run is written to `evals/results/`. Provider quota errors are reported as "not graded", not as failures.

The runs cost ₹0 on the free tiers. The paid-equivalent cost uses the providers' standard per-token rates in `scripts/eval/prices.json` (checked 2026-12-24).

<!-- prettier-ignore-start -->
<!-- EVAL:START -->
Latest run: 2026-12-22, temperature 0, 40 intents. The model and every setting are recorded in the run's report in `evals/results/`.

| Task success | Constraint violations | Hallucination rate | Hallucination suite | Avg tool calls | p50 / p95 per intent | Cost (paid-equivalent) |
|---|---|---|---|---|---|---|
| 37/40 | 0 | 13% | 10/10 | 4.8 | 42.9 s / 78.5 s | $0.2195 (₹0 on free tier) |
<!-- EVAL:END -->
<!-- prettier-ignore-end -->

## Data and enrichment

- `data/raw`: the supplied dataset (120 restaurants, 3,000 dishes, 40 intents), checked by `pnpm data:verify`.
- `data/enrichment/dish_facts.v1.json`: facts for the 46 dish types.
  - It covers aliases, course, usual ingredients, "may contain" and Jain conflicts with confidence levels, nutrition ranges and photos.
  - Rebuild with `pnpm enrich:fetch && pnpm enrich:build`. Every family is reviewed by a person before it is marked `reviewed: true`.
- `data/enrichment/redirects.v1.json`: answers for dishes Twiggy doesn't sell (pizza, momos…) with safe alternatives.

## Attributions

- **Dataset:** Twiggy Genie dataset v1, India AI Open Round 2.
- **USDA FNDDS** (Food and Nutrient Database for Dietary Studies), release 2024-10-31: U.S. Department of Agriculture, Agricultural Research Service. Public domain (CC0).
- **UK CoFID 2021** (McCance and Widdowson's Composition of Foods Integrated Dataset): Public Health England. Contains public sector information licensed under the Open Government Licence v3.0.
- **Wikipedia**, CC BY-SA 4.0: used only as evidence for curated facts; no article text is stored or shown. The articles used, with revision ids, are listed under `sources` in `dish_facts.v1.json`.
- **Dish photos:** Wikimedia Commons, under the licence shown with each photo (CC0, public domain, CC BY or CC BY-SA). The author and licence are shown on hover in the app (and in the landing page footer) and stored with each family's `image` in `dish_facts.v1.json`.
- **Weather:** [Open-Meteo](https://open-meteo.com/), CC BY 4.0.
- **Web design:** rules adapted from [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky, CC BY 4.0; dark colour tokens from [hallmark](https://github.com/nutlope/hallmark), MIT; line figures from [hairline](https://github.com/lucasmarkes/hairline) by Lucas Marques, MIT. Fonts: Anton and Public Sans, SIL Open Font License.
