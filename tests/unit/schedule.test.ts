import { describe, expect, it } from 'vitest';
import {
  buildSchedule,
  dueTransitions,
  nextTransitionAt,
} from '../../apps/server/src/modules/orders/schedule.js';

const cfg = { SIM_SPEED: 10, SIM_ACCEPT_SECONDS: 15, SIM_PREPARING_DELAY_SECONDS: 30 };
const t0 = new Date('2026-12-22T08:00:00Z');
const s = buildSchedule(t0, 18, 20, cfg);
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

describe('order schedule', () => {
  it('follows the plan formulas (18-min prep → 108 s at SIM_SPEED 10)', () => {
    expect(s).toEqual({
      placed_at: '2026-12-22T08:00:00.000Z',
      accepted_at: '2026-12-22T08:00:15.000Z',
      preparing_at: '2026-12-22T08:00:45.000Z',
      out_for_delivery_at: '2026-12-22T08:02:33.000Z',
      delivered_at: '2026-12-22T08:04:33.000Z',
    });
  });
  it('lists every passed stage in order, with scheduled times', () => {
    expect(dueTransitions('PLACED', s, at(10))).toEqual([]);
    expect(dueTransitions('PLACED', s, at(50)).map((d) => d.to)).toEqual(['ACCEPTED', 'PREPARING']);
    expect(dueTransitions('PLACED', s, at(1000)).map((d) => [d.to, d.at.toISOString()])).toEqual([
      ['ACCEPTED', s.accepted_at],
      ['PREPARING', s.preparing_at],
      ['OUT_FOR_DELIVERY', s.out_for_delivery_at],
      ['DELIVERED', s.delivered_at],
    ]);
    expect(dueTransitions('PREPARING', s, at(1000)).map((d) => d.to)).toEqual([
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
  });
  it('terminal states never move', () => {
    expect(dueTransitions('DELIVERED', s, at(99999))).toEqual([]);
    expect(dueTransitions('CANCELLED', s, at(99999))).toEqual([]);
    expect(nextTransitionAt('CANCELLED', s)).toBeNull();
    expect(nextTransitionAt('DELIVERED', s)).toBeNull();
    expect(nextTransitionAt('PLACED', s)!.toISOString()).toBe(s.accepted_at);
  });
});
