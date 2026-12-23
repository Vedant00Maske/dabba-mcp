import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { Client, signup, startHarness, type Harness } from '../helpers/app.js';
import { refreshOverlay } from '../../apps/server/src/modules/catalogue/catalogue.js';
import { createContextService } from '../../apps/server/src/modules/context/context.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

describe('catalogue REST', () => {
  it('public lists need no login and never include descriptions', async () => {
    const res = await new Client(h).get('/api/catalogue/restaurants?city=bangalore');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toMatch(/public/);
    expect(res.json().restaurants).toHaveLength(20);
    expect(res.body).not.toMatch(/description|about|closed today/i);
    expect((await new Client(h).get('/api/catalogue/cities')).json().cities).toHaveLength(6);
  });

  it('GET /api/context gives time of day, weather and greeting chips for the user city', async () => {
    const { client } = await signup(h, { city: 'Pune', diet: 'veg' });
    expect((await new Client(h).get('/api/context')).statusCode).toBe(401);
    // No context service (tests): time of day only, never a network call.
    expect((await client.get('/api/context')).json()).toMatchObject({
      city: 'Pune',
      local_time: '13:30',
      meal: 'lunch',
      suggestions: [{ label: 'Lunch time — something filling?' }, { label: 'Something light' }],
    });
    h.deps.context = createContextService({ cities: h.deps.catalogue.cities, pin: 'rain' });
    try {
      const res = await client.get('/api/context');
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.json().weather.condition).toBe('rain');
      expect(res.json().suggestions[0].label).toBe('Raining in Pune — something hot?');
    } finally {
      delete h.deps.context;
    }
  });

  it('GET /api/search parses query strings strictly and personalises', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'] });
    const res = await client.get(
      '/api/search?spice=spicy&max_total=300&max_eta_minutes=30&limit=10&dishes_per_restaurant=5',
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json().applied).toMatchObject({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      max_total: 300,
    });
    expect((await client.get('/api/search?user_id=x')).statusCode).toBe(400);
    expect((await client.get('/api/search?max_price=abc')).statusCode).toBe(400);
    expect((await new Client(h).get('/api/search')).statusCode).toBe(401);
  });

  it('GET /api/restaurants/R001/menu returns 25 annotated dishes; bad ids are 404', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'veg' });
    const menu = (await client.get('/api/restaurants/R001/menu')).json();
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes.find((d: { id: string }) => d.id === 'D0002').for_you.status).toBe(
      'blocked',
    );
    expect((await client.get('/api/restaurants/R999/menu')).json().error.code).toBe(
      'RESTAURANT_NOT_FOUND',
    );
    expect((await client.get('/api/restaurants/hello/menu')).statusCode).toBe(404);
    expect((await client.get('/api/dishes/D0001')).json().dish.id).toBe('D0001');
  });

  it('the live overlay reflects runtime open/closed changes', async () => {
    const { client } = await signup(h, { city: 'Bengaluru', diet: 'nonveg' });
    await h.db.execute(sql`UPDATE restaurants SET is_open = true WHERE id = 'R013'`);
    try {
      await refreshOverlay(h.deps.catalogue, h.db, Date.now(), true);
      expect((await client.get('/api/restaurants/R013/menu')).json().restaurant.is_open).toBe(true);
    } finally {
      await h.db.execute(sql`UPDATE restaurants SET is_open = false WHERE id = 'R013'`);
      await refreshOverlay(h.deps.catalogue, h.db, Date.now(), true);
    }
  });
});
