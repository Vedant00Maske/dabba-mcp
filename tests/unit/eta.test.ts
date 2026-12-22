import { describe, expect, it } from 'vitest';
import { cartEta, dishEta, distanceKm, travelMin } from '../../apps/server/src/modules/eta/eta.js';
import { isOpenNow } from '../../apps/server/src/modules/catalogue/hours.js';

describe('eta', () => {
  it('haversine is right for a known pair (Bengaluru centre → R001)', () => {
    expect(
      distanceKm({ lat: 12.96801, lng: 77.5871 }, { lat: 13.04221, lng: 77.61355 }),
    ).toBeCloseTo(8.75, 1);
  });
  it('travel = km × 1.3 / speed × 60, rounded up', () => {
    expect(travelMin(10, 1.3, 20)).toBe(39);
    expect(travelMin(0.1, 1.3, 20)).toBe(1);
  });
  it('dish and cart ETA', () => {
    expect(dishEta(18, 20)).toBe(38);
    expect(cartEta([10, 25, 18], 20)).toBe(45);
  });
});

describe('isOpenNow (IST)', () => {
  const at = (hhmmIst: string) => {
    const [h, m] = hhmmIst.split(':').map(Number) as [number, number];
    return new Date(Date.UTC(2026, 11, 22, h, m) - 330 * 60000);
  };
  it.each([
    ['10:00', '23:00', '09:59', false],
    ['10:00', '23:00', '10:00', true],
    ['10:00', '23:00', '23:00', false],
    ['18:00', '02:00', '17:59', false],
    ['18:00', '02:00', '23:30', true],
    ['18:00', '02:00', '01:59', true],
    ['18:00', '02:00', '02:00', false],
  ])('%s-%s at %s → %s', (o, c, t, want) => expect(isOpenNow(o, c, at(t))).toBe(want));
});
