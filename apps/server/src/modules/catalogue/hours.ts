// Opening hours in India time (IST = UTC+5:30, no DST). Informational unless ENFORCE_OPEN_HOURS (D12).
const IST_OFFSET_MIN = 330;

export function istMinutesOfDay(now: Date): number {
  return Math.floor((now.getTime() / 60000 + IST_OFFSET_MIN) % 1440);
}

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Overnight-aware: "18:00-02:00" is open at 01:00. */
export function isOpenNow(opensAt: string, closesAt: string, now: Date): boolean {
  const t = istMinutesOfDay(now);
  const o = toMin(opensAt);
  const c = toMin(closesAt);
  return c > o ? t >= o && t < c : t >= o || t < c;
}
