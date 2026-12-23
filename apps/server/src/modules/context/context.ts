// Time of day and weather (PLAN.md 9.11). Nudges ranking a little and drives Genie's greeting chips;
// never ETA or hard filters, so results stay predictable.
import type { SnapshotCity } from '@twiggy/shared';
import { istMinutesOfDay } from '../catalogue/hours.js';

export type Meal = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'late_night';
export type Weather = {
  temp_c: number;
  condition: 'clear' | 'rain' | 'cloudy';
  hot: boolean;
  cold: boolean;
};
export type Context = { local_time: string; meal: Meal; weather?: Weather };

/** India time buckets: breakfast 06–11, lunch 11–15, snack 15–19, dinner 19–23, late_night 23–06. */
export function mealAt(now: Date): Meal {
  const h = Math.floor(istMinutesOfDay(now) / 60);
  if (h >= 6 && h < 11) return 'breakfast';
  if (h >= 11 && h < 15) return 'lunch';
  if (h >= 15 && h < 19) return 'snack';
  if (h >= 19 && h < 23) return 'dinner';
  return 'late_night';
}

export function contextAt(now: Date, weather?: Weather): Context {
  const m = istMinutesOfDay(now);
  const local_time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return weather ? { local_time, meal: mealAt(now), weather } : { local_time, meal: mealAt(now) };
}

// WMO weather codes as used by Open-Meteo: 51–67 drizzle/rain, 80–82 showers, 95–99 thunderstorm.
const isRainCode = (c: number) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;

export function toWeather(cur: {
  temperature_2m: number;
  precipitation: number;
  weather_code: number;
}): Weather {
  const rain = cur.precipitation > 0.2 || isRainCode(cur.weather_code);
  return {
    temp_c: Math.round(cur.temperature_2m),
    condition: rain ? 'rain' : cur.weather_code <= 1 ? 'clear' : 'cloudy',
    hot: cur.temperature_2m >= 32,
    cold: cur.temperature_2m <= 18,
  };
}

/** Fixed weather for demos and evals (CONTEXT_PIN); 'none' means no weather at all. */
export const WEATHER_PINS = {
  none: undefined,
  clear: { temp_c: 26, condition: 'clear', hot: false, cold: false },
  rain: { temp_c: 24, condition: 'rain', hot: false, cold: false },
  hot: { temp_c: 36, condition: 'clear', hot: true, cold: false },
  cold: { temp_c: 14, condition: 'cloudy', hot: false, cold: true },
} satisfies Record<string, Weather | undefined>;
export type WeatherPin = keyof typeof WEATHER_PINS;

export type ContextService = {
  /** Waits for the weather on a cache miss (at most the fetch timeout). */
  get(city: string, now: Date): Promise<Context>;
  /** Never waits: cached weather only; a stale or missing entry starts a refresh. */
  peek(city: string, now: Date): Context;
};

const TTL_MS = 30 * 60_000;
// PLAN 9.11 said 1 s, but a cold TLS connection to Open-Meteo takes about 1.3 s (warm: 0.3 s). Only
// get() waits, and only /api/context calls it; search and Genie turns use peek() and never wait.
const FETCH_TIMEOUT_MS = 2500;
const FAIL_TTL_MS = 5 * 60_000; // don't pay the 1 s timeout on every request while Open-Meteo is down

export function createContextService(opts: {
  cities: Map<string, SnapshotCity>;
  pin?: WeatherPin;
  fetch?: typeof fetch;
}): ContextService {
  const doFetch = opts.fetch ?? fetch;
  type Entry = {
    at: number;
    ttl: number;
    weather?: Weather;
    pending?: Promise<Weather | undefined>;
  };
  const cache = new Map<string, Entry>();

  async function fetchWeather(c: SnapshotCity): Promise<Weather | undefined> {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${c.centroidLat.toFixed(3)}` +
      `&longitude=${c.centroidLng.toFixed(3)}&current=temperature_2m,precipitation,weather_code`;
    try {
      const res = await doFetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { current?: Parameters<typeof toWeather>[0] };
      return body.current ? toWeather(body.current) : undefined;
    } catch {
      return undefined; // silently skipped (9.11)
    }
  }

  function refresh(city: string, now: Date): Promise<Weather | undefined> {
    const c = opts.cities.get(city);
    if (!c) return Promise.resolve(undefined);
    const entry = cache.get(city);
    if (entry?.pending) return entry.pending;
    const pending = fetchWeather(c).then((weather) => {
      cache.set(city, { at: now.getTime(), ttl: weather ? TTL_MS : FAIL_TTL_MS, weather });
      return weather;
    });
    cache.set(city, { at: 0, ttl: 0, ...entry, pending });
    return pending;
  }

  const fresh = (e: Entry | undefined, now: Date): e is Entry =>
    !!e && now.getTime() - e.at < e.ttl;

  return {
    async get(city, now) {
      if (opts.pin) return contextAt(now, WEATHER_PINS[opts.pin]);
      const e = cache.get(city);
      return contextAt(now, fresh(e, now) ? e.weather : await refresh(city, now));
    },
    peek(city, now) {
      if (opts.pin) return contextAt(now, WEATHER_PINS[opts.pin]);
      const e = cache.get(city);
      if (!fresh(e, now)) void refresh(city, now);
      return contextAt(now, e?.weather);
    },
  };
}

/** 0–1 fit for the ranker's small `context` weight: meal match and weather match, half each. */
export function contextFit(
  fam: { course: string[]; served: 'hot' | 'cold' | 'any' | null },
  ctx: Context,
  openNow: boolean,
): number {
  const mealOk =
    ctx.meal === 'late_night'
      ? openNow
      : ctx.meal === 'lunch' || ctx.meal === 'dinner'
        ? fam.course.includes('main') || fam.course.includes('side')
        : fam.course.includes(ctx.meal);
  const w = ctx.weather;
  const weatherOk =
    !!w &&
    (w.condition === 'rain' || w.cold ? fam.served === 'hot' : w.hot && fam.served === 'cold');
  return (mealOk ? 0.5 : 0) + (weatherOk ? 0.5 : 0);
}

export type Suggestion = { label: string; message: string };

/** Greeting chips (PLAN.md 17): plain requests the user can send with one tap. */
export function suggestions(ctx: Context, city: string): Suggestion[] {
  const out: Suggestion[] = [];
  const w = ctx.weather;
  if (w?.condition === 'rain')
    out.push({
      label: `Raining in ${city} — something hot?`,
      message: "It's raining, suggest something hot",
    });
  else if (w?.cold)
    out.push({
      label: `${w.temp_c}°C in ${city} — something hot?`,
      message: "It's chilly, suggest something hot",
    });
  else if (w?.hot)
    out.push({
      label: `${w.temp_c}°C in ${city} — something cool?`,
      message: "It's hot, suggest something cold",
    });
  const meal: Record<Meal, Suggestion> = {
    breakfast: { label: 'Breakfast time — something quick?', message: 'Suggest a quick breakfast' },
    lunch: { label: 'Lunch time — something filling?', message: 'Suggest a filling lunch' },
    snack: { label: 'Snack time?', message: 'Suggest a snack' },
    dinner: { label: 'Dinner ideas?', message: 'Suggest something for dinner' },
    late_night: { label: 'Up late — a light bite?', message: 'Suggest something light' },
  };
  out.push(meal[ctx.meal]);
  if (ctx.meal !== 'late_night')
    out.push({ label: 'Something light', message: 'Suggest something light' });
  return out;
}
