// Layout for the daylight strip on Today: which hours to show, where the
// sky turns light and dark, and where each block goes (lanes for overlaps).

export interface StripInput {
  /** Local 'YYYY-MM-DDTHH:mm' start and end. */
  start: string;
  end: string;
  key: string;
  label: string;
  kind: 'event' | 'trip';
}

export interface StripBlock extends StripInput {
  /** Percent of the strip's width. */
  left: number;
  width: number;
  lane: number;
}

export interface StripLayout {
  /** First and last hour shown (whole hours, 0–24). */
  from: number;
  to: number;
  blocks: StripBlock[];
  lanes: number;
  /** Percent positions of sunrise and sunset (null: the sun doesn't rise or set, or it's off the strip). */
  rise: number | null;
  set: number | null;
  /** Percent position of now (null when not inside the strip). */
  now: number | null;
}

const MAX_LANES = 3;

/** Minutes from midnight of 'YYYY-MM-DDTHH:mm' on `date`, clamped to that day. */
export function minuteOfDay(local: string, date: string): number {
  if (local.slice(0, 10) < date) return 0;
  if (local.slice(0, 10) > date) return 1440;
  const [h, m] = local.slice(11, 16).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Lay out the strip. `riseMin`/`setMin` are sunrise/sunset in local minutes
 * (null when none); `nowMin` is now in local minutes, or null on another day.
 * Shows 07–19 at least, widened to fit the day's blocks and the sun.
 */
export function stripLayout(items: StripInput[], date: string, riseMin: number | null, setMin: number | null, nowMin: number | null): StripLayout {
  const spans = items
    .map((it) => ({ it, s: minuteOfDay(it.start, date), e: Math.max(minuteOfDay(it.end, date), minuteOfDay(it.start, date) + 10) }))
    .filter((x) => x.e > 0 && x.s < 1440)
    .sort((a, b) => a.s - b.s || b.e - a.e);
  let lo = 7 * 60;
  let hi = 19 * 60;
  for (const x of spans) {
    lo = Math.min(lo, x.s);
    hi = Math.max(hi, x.e);
  }
  if (riseMin != null) lo = Math.min(lo, riseMin - 60);
  if (setMin != null) hi = Math.max(hi, setMin + 60);
  const from = Math.max(0, Math.floor(lo / 60));
  const to = Math.min(24, Math.ceil(hi / 60));
  const total = (to - from) * 60;
  const pct = (min: number) => ((min - from * 60) / total) * 100;
  const inside = (min: number | null) => (min != null && min >= from * 60 && min <= to * 60 ? pct(min) : null);

  const laneEnds: number[] = [];
  const blocks: StripBlock[] = [];
  for (const x of spans) {
    let lane = laneEnds.findIndex((end) => end <= x.s);
    if (lane < 0) lane = laneEnds.length < MAX_LANES ? laneEnds.length : laneEnds.indexOf(Math.min(...laneEnds));
    laneEnds[lane] = x.e;
    const s = Math.max(x.s, from * 60);
    const e = Math.min(x.e, to * 60);
    blocks.push({ ...x.it, left: pct(s), width: Math.max(pct(e) - pct(s), 0.5), lane });
  }
  return { from, to, blocks, lanes: Math.max(1, laneEnds.length), rise: inside(riseMin), set: inside(setMin), now: inside(nowMin) };
}
