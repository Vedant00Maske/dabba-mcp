// ETA (PLAN.md 9.7). Pure functions; every value rounded up to whole minutes.
import { haversineKm, travelMinutes } from '@twiggy/shared';

export type LatLng = { lat: number; lng: number };

export function distanceKm(from: LatLng, to: LatLng): number {
  return haversineKm(from, to);
}

export function travelMin(distance: number, roadFactor: number, speedKmph: number): number {
  return travelMinutes(distance, roadFactor, speedKmph);
}

export function dishEta(prepMinutes: number, travel: number): number {
  return Math.ceil(prepMinutes) + travel;
}

/** Kitchen cooks in parallel: the slowest item decides. */
export function cartEta(prepMinutes: readonly number[], travel: number): number {
  return Math.ceil(Math.max(0, ...prepMinutes)) + travel;
}
