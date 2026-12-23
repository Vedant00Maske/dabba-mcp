// Catalogue, search, menu and dish routes (PLAN.md 10.1). Personalised responses are private, no-store.
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CITY_NAMES } from '@twiggy/shared';
import { searchDeps, type AppDeps } from '../deps.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';
import { isRestaurantOpen, refreshOverlay } from '../modules/catalogue/catalogue.js';
import { getDishInfo, getMenu } from '../modules/catalogue/menu.js';
import { contextAt, suggestions } from '../modules/context/context.js';
import { cachedProfile } from '../modules/profile/service.js';
import { normaliseCity } from '../modules/profile/normalise.js';
import { search, SearchInputSchema } from '../modules/search/search.js';

const NUMBER_KEYS = [
  'max_price',
  'quantity',
  'max_total',
  'min_rating',
  'max_eta_minutes',
  'spice_max',
  'spice_min',
  'max_kcal',
  'min_protein_g',
  'limit',
  'dishes_per_restaurant',
];
const ARRAY_KEYS = ['cuisines', 'tags', 'include_ingredients', 'exclude_ingredients'];

/** Query strings are all text: turn "300" into 300 and "a,b" into ["a","b"], then validate strictly. */
export function parseSearchQuery(q: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(q)) {
    const s = Array.isArray(v) ? v.join(',') : String(v);
    if (NUMBER_KEYS.includes(k)) out[k] = s.trim() === '' ? undefined : Number(s);
    else if (ARRAY_KEYS.includes(k))
      out[k] = s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    else out[k] = s;
  }
  return SearchInputSchema.parse(out);
}

const RestaurantId = z.string().regex(/^R\d{3}$/);
const DishId = z.string().regex(/^D\d{4}$/);

export function registerCatalogueRoutes(app: FastifyInstance, deps: AppDeps) {
  const auth = requireAuth(deps);
  const fresh = () => refreshOverlay(deps.catalogue, deps.db).catch(() => undefined);

  app.get('/api/catalogue/cities', async (_req, reply) => {
    reply.header('cache-control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return { ok: true, cities: [...CITY_NAMES] };
  });

  app.get<{ Querystring: { city?: string } }>('/api/catalogue/restaurants', async (req, reply) => {
    const city = req.query.city ? normaliseCity(req.query.city) : null;
    if (req.query.city && !city)
      throw new AppError('UNSUPPORTED_CITY', `Unknown city ${req.query.city}.`, 400, {
        supported_cities: [...CITY_NAMES],
      });
    await fresh();
    const cat = deps.catalogue;
    reply.header('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
    return {
      ok: true,
      restaurants: [...cat.restaurants.values()]
        .filter((r) => !city || r.city === city)
        .map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          is_open: isRestaurantOpen(cat, r.id),
          hours: `${r.opensAt}–${r.closesAt}`,
        })),
    };
  });

  app.get('/api/search', { preHandler: auth }, async (req, reply) => {
    const input = parseSearchQuery(req.query as Record<string, unknown>);
    await fresh();
    reply.header('cache-control', 'private, no-store');
    return search(searchDeps(deps), await cachedProfile(deps, req.auth!.userId), input);
  });

  app.get<{ Params: { id: string } }>(
    '/api/restaurants/:id/menu',
    { preHandler: auth },
    async (req, reply) => {
      const id = RestaurantId.safeParse(req.params.id);
      if (!id.success)
        throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant with id ${req.params.id}.`, 404);
      await fresh();
      reply.header('cache-control', 'private, no-store');
      return {
        ok: true,
        ...getMenu(searchDeps(deps), await cachedProfile(deps, req.auth!.userId), id.data),
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/dishes/:id',
    { preHandler: auth },
    async (req, reply) => {
      const id = DishId.safeParse(req.params.id);
      if (!id.success)
        throw new AppError('DISH_NOT_FOUND', `No dish with id ${req.params.id}.`, 404);
      await fresh();
      reply.header('cache-control', 'private, no-store');
      return {
        ok: true,
        ...getDishInfo(searchDeps(deps), await cachedProfile(deps, req.auth!.userId), id.data),
      };
    },
  );

  // Greeting chips (PLAN.md 9.11, 17): time of day and weather in the user's city.
  app.get('/api/context', { preHandler: auth }, async (req, reply) => {
    const { city } = await cachedProfile(deps, req.auth!.userId);
    const now = deps.now();
    const ctx = deps.context ? await deps.context.get(city, now) : contextAt(now);
    reply.header('cache-control', 'private, no-store');
    return { ok: true, city, ...ctx, suggestions: suggestions(ctx, city) };
  });

  app.get('/api/healthz', async () => ({ ok: true }));

  app.get('/api/readyz', async (_req, reply) => {
    try {
      const res = await deps.db.execute<{ value: string }>(
        sql`SELECT value FROM app_meta WHERE key = 'catalogue_version'`,
      );
      const dbVersion = res.rows[0]?.value ?? null;
      const ok = dbVersion === deps.catalogue.version;
      return reply.status(ok ? 200 : 503).send({
        ok,
        database: 'up',
        snapshot_version: deps.catalogue.version,
        db_catalogue_version: dbVersion,
      });
    } catch {
      return reply.status(503).send({ ok: false, database: 'down' });
    }
  });
}
