// The order schedule is fixed when the order is placed (PLAN.md 9.9). Pure functions.
export type OrderStatus =
  'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
export const FLOW: readonly OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];
export const CANCELLABLE: readonly OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING'];

export type Schedule = {
  placed_at: string;
  accepted_at: string;
  preparing_at: string;
  out_for_delivery_at: string;
  delivered_at: string;
};
const KEY: Record<Exclude<OrderStatus, 'CANCELLED'>, keyof Schedule> = {
  PLACED: 'placed_at',
  ACCEPTED: 'accepted_at',
  PREPARING: 'preparing_at',
  OUT_FOR_DELIVERY: 'out_for_delivery_at',
  DELIVERED: 'delivered_at',
};

export type SimConfig = {
  SIM_SPEED: number;
  SIM_ACCEPT_SECONDS: number;
  SIM_PREPARING_DELAY_SECONDS: number;
};

export function buildSchedule(
  placedAt: Date,
  maxPrepMinutes: number,
  travelMinutes: number,
  c: SimConfig,
): Schedule {
  const t0 = placedAt.getTime();
  const accepted = t0 + c.SIM_ACCEPT_SECONDS * 1000;
  const preparing = accepted + c.SIM_PREPARING_DELAY_SECONDS * 1000;
  const out = preparing + (maxPrepMinutes * 60_000) / c.SIM_SPEED;
  const delivered = out + (travelMinutes * 60_000) / c.SIM_SPEED;
  const iso = (ms: number) => new Date(Math.round(ms)).toISOString();
  return {
    placed_at: iso(t0),
    accepted_at: iso(accepted),
    preparing_at: iso(preparing),
    out_for_delivery_at: iso(out),
    delivered_at: iso(delivered),
  };
}

export const stageTime = (s: Schedule, status: Exclude<OrderStatus, 'CANCELLED'>) =>
  new Date(s[KEY[status]]);

/** Every stage after `status` whose scheduled time has passed, in order. */
export function dueTransitions(
  status: OrderStatus,
  s: Schedule,
  now: Date,
): Array<{ to: OrderStatus; at: Date }> {
  if (status === 'CANCELLED' || status === 'DELIVERED') return [];
  const out: Array<{ to: OrderStatus; at: Date }> = [];
  for (const next of FLOW.slice(FLOW.indexOf(status) + 1) as Array<
    Exclude<OrderStatus, 'CANCELLED'>
  >) {
    const at = stageTime(s, next);
    if (at > now) break;
    out.push({ to: next, at });
  }
  return out;
}

/** The next future stage time, or null once delivered. */
export function nextTransitionAt(status: OrderStatus, s: Schedule): Date | null {
  if (status === 'CANCELLED' || status === 'DELIVERED') return null;
  const next = FLOW[FLOW.indexOf(status) + 1] as Exclude<OrderStatus, 'CANCELLED'>;
  return stageTime(s, next);
}
