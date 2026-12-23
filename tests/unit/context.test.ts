import { describe, expect, it, vi } from 'vitest';
import {
  contextAt,
  contextFit,
  createContextService,
  mealAt,
  suggestions,
  toWeather,
} from '../../apps/server/src/modules/context/context.js';
import { buildContext } from '../../apps/server/src/genie/context.js';
import { pickUsual, type UsualRow } from '../../apps/server/src/modules/orders/usual.js';
import { search } from '../../apps/server/src/modules/search/search.js';
import { testDeps, testProfile } from '../helpers/catalogue.js';

const ist = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+05:30`);
const cities = testDeps().catalogue.cities;
const reply = (current: object) =>
  ({ ok: true, json: async () => ({ current }) }) as unknown as Response;
const RAIN = { temperature_2m: 24.4, precipitation: 1.2, weather_code: 63 };

describe('time of day (PLAN 9.11 buckets, India time)', () => {
  it.each([
    ['05:59', 'late_night'],
    ['06:00', 'breakfast'],
    ['10:59', 'breakfast'],
    ['11:00', 'lunch'],
    ['15:00', 'snack'],
    ['19:00', 'dinner'],
    ['23:00', 'late_night'],
  ])('%s is %s', (t, meal) => expect(mealAt(ist(t))).toBe(meal));

  it('local time is HH:MM in India time', () => {
    expect(contextAt(ist('13:05')).local_time).toBe('13:05');
  });
});

describe('weather mapping', () => {
  it('rain from precipitation or a rain code; hot ≥ 32, cold ≤ 18', () => {
    expect(toWeather(RAIN)).toEqual({ temp_c: 24, condition: 'rain', hot: false, cold: false });
    expect(toWeather({ temperature_2m: 25, precipitation: 0, weather_code: 95 }).condition).toBe(
      'rain',
    );
    expect(toWeather({ temperature_2m: 32, precipitation: 0, weather_code: 0 })).toMatchObject({
      condition: 'clear',
      hot: true,
    });
    expect(toWeather({ temperature_2m: 18, precipitation: 0, weather_code: 3 })).toMatchObject({
      condition: 'cloudy',
      cold: true,
    });
  });
});

describe('context service', () => {
  it('caches weather for 30 minutes per city', async () => {
    const fetch = vi.fn(async () => reply(RAIN));
    const svc = createContextService({ cities, fetch });
    const t = ist('13:00');
    expect((await svc.get('Pune', t)).weather?.condition).toBe('rain');
    await svc.get('Pune', new Date(t.getTime() + 29 * 60_000));
    expect(fetch).toHaveBeenCalledTimes(1);
    await svc.get('Pune', new Date(t.getTime() + 31 * 60_000));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toMatch(
      /^https:\/\/api\.open-meteo\.com\//,
    );
  });

  it('a failure means no weather, and is not retried for 5 minutes', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('timeout');
    });
    const svc = createContextService({ cities, fetch });
    const t = ist('13:00');
    const ctx = await svc.get('Pune', t);
    expect(ctx.weather).toBeUndefined();
    expect(ctx.meal).toBe('lunch');
    await svc.get('Pune', new Date(t.getTime() + 4 * 60_000));
    expect(fetch).toHaveBeenCalledTimes(1);
    await svc.get('Pune', new Date(t.getTime() + 6 * 60_000));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('peek never waits; it starts a refresh and later peeks see the weather', async () => {
    const fetch = vi.fn(async () => reply(RAIN));
    const svc = createContextService({ cities, fetch });
    expect(svc.peek('Pune', ist('13:00')).weather).toBeUndefined();
    await vi.waitFor(() => expect(svc.peek('Pune', ist('13:01')).weather).toBeDefined());
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a pin never calls the network; unknown cities get no weather', async () => {
    const fetch = vi.fn(async () => reply(RAIN));
    expect(
      (await createContextService({ cities, fetch, pin: 'hot' }).get('Pune', ist('13:00'))).weather
        ?.hot,
    ).toBe(true);
    expect(
      (await createContextService({ cities, fetch, pin: 'none' }).get('Pune', ist('13:00')))
        .weather,
    ).toBeUndefined();
    expect(
      (await createContextService({ cities, fetch }).get('Atlantis', ist('13:00'))).weather,
    ).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('ranking fit and greeting chips', () => {
  const rain = contextAt(ist('08:00'), toWeather(RAIN));
  it('breakfast + rain favours hot breakfast dishes', () => {
    expect(contextFit({ course: ['breakfast'], served: 'hot' }, rain, true)).toBe(1);
    expect(contextFit({ course: ['main'], served: 'cold' }, rain, true)).toBe(0);
  });
  it('hot weather favours cold dishes; late night favours open restaurants', () => {
    const hot = contextAt(ist('23:30'), { temp_c: 36, condition: 'clear', hot: true, cold: false });
    expect(contextFit({ course: ['dessert'], served: 'cold' }, hot, true)).toBe(1);
    expect(contextFit({ course: ['dessert'], served: 'cold' }, hot, false)).toBe(0.5);
  });
  it('chips name the weather and the meal', () => {
    expect(suggestions(rain, 'Pune').map((s) => s.label)).toEqual([
      'Raining in Pune — something hot?',
      'Breakfast time — something quick?',
      'Something light',
    ]);
    expect(suggestions(contextAt(ist('13:00')), 'Pune')[0]!.message).toBe(
      'Suggest a filling lunch',
    );
  });

  it('search asks for the context of the profile city and still applies hard filters', () => {
    const contextFor = vi.fn(() => rain);
    const res = search(testDeps({ contextFor }), testProfile('Pune', 'veg'), {
      quantity: 1,
      sort: 'best',
      limit: 5,
      dishes_per_restaurant: 3,
    });
    expect(contextFor).toHaveBeenCalledWith('Pune');
    expect(res.results.length).toBeGreaterThan(0);
  });

  it('Genie context block shows the weather', () => {
    const block = buildContext({
      profile: testProfile('Pune', 'veg'),
      highValue: 2000,
      cart: { version: 0, restaurant: null, items: [], total: 0 },
      constraints: {} as never,
      pending: null,
      latestOrderStatus: null,
      usual: null,
      language: 'English',
      now: ist('13:05'),
      weather: toWeather(RAIN),
    });
    expect(block).toMatch(/Now: Tue 13:05 India time \(lunch\) · 24°C rain/);
    expect(block).toContain('Usual order: none');
  });

  it('Genie context block names the usual order and how to reorder it', () => {
    const block = buildContext({
      profile: testProfile('Pune', 'veg'),
      highValue: 2000,
      cart: { version: 0, restaurant: null, items: [], total: 0 },
      constraints: {} as never,
      pending: null,
      latestOrderStatus: 'DELIVERED',
      usual: {
        order_id: '00000000-0000-4000-8000-000000000001',
        restaurant_id: 'R001',
        restaurant: 'Chaat Hub 1',
        items: [{ dish_id: 'D0001', name: 'Masala Dosa', quantity: 2 }],
        times: 3,
      },
      language: 'English',
      now: ist('13:05'),
    });
    expect(block).toContain(
      'Usual order: 2× Masala Dosa [D0001] from Chaat Hub 1 (R001) · ordered 3 times · if the user wants it, call reorder with order_id=00000000-0000-4000-8000-000000000001',
    );
  });
});

describe('usual order (G2)', () => {
  const row = (order: string, dish: string, qty = 1, rest = 'R001'): UsualRow => ({
    order_id: order,
    restaurant_id: rest,
    restaurant: `Restaurant ${rest}`,
    placed_at: new Date(),
    dish_id: dish,
    name: dish,
    quantity: qty,
  });

  it('no orders → null', () => {
    expect(pickUsual([])).toBeNull();
  });

  it('no repeated set → the most recent order, times 1', () => {
    const u = pickUsual([row('o3', 'D0003'), row('o2', 'D0002'), row('o1', 'D0001')]);
    expect(u).toMatchObject({ order_id: 'o3', times: 1, items: [{ dish_id: 'D0003' }] });
  });

  it('the most frequent identical set wins, pointing at its newest order', () => {
    const u = pickUsual([
      row('o5', 'D0009'),
      row('o4', 'D0001', 2),
      row('o4', 'D0002'),
      row('o3', 'D0002'), // same set as o4 in another row order
      row('o3', 'D0001', 2),
      row('o2', 'D0001', 2),
      row('o2', 'D0002'),
      row('o1', 'D0009'),
    ]);
    expect(u).toMatchObject({ order_id: 'o4', restaurant_id: 'R001', times: 3 });
  });

  it('quantity and restaurant are part of the set', () => {
    const u = pickUsual([
      row('o3', 'D0001', 1),
      row('o2', 'D0001', 2),
      row('o1', 'D0001', 1, 'R002'),
    ]);
    expect(u).toMatchObject({ order_id: 'o3', times: 1 });
  });

  it('a tie goes to the set ordered most recently', () => {
    const u = pickUsual([
      row('o4', 'D0002'),
      row('o3', 'D0001'),
      row('o2', 'D0002'),
      row('o1', 'D0001'),
    ]);
    expect(u).toMatchObject({ order_id: 'o4', times: 2 });
  });
});
