// Distance helpers for ETA (PLAN.md 9.7).
const EARTH_RADIUS_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Straight-line km × road factor ÷ speed, rounded up to whole minutes. */
export function travelMinutes(distanceKm: number, roadFactor: number, speedKmph: number): number {
  return Math.ceil(((distanceKm * roadFactor) / speedKmph) * 60);
}
