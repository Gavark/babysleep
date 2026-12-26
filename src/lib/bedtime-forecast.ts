/**
 * Bedtime learned from the baby's own recent days, instead of the age table.
 *
 * A weighted ridge regression over the last FORECAST_DAYS days predicts the
 * bedtime from the wake-up time and the moment the baby has been awake since.
 * Every past day is first cut at the current time of day, so at 1 pm today is
 * compared with what past days looked like at 1 pm: whether another nap
 * usually follows is learned rather than assumed.
 */
import { collectNaps, plausibleAwakeBeforeBed, type NapEntry } from '#lib/naps.ts';
import { formatHHMM, isValidHHMM, parseHHMM } from '#lib/time.ts';

/** How far back the server reads. */
export const FORECAST_DAYS = 60;
/** With fewer usable days, callers fall back to the age table. */
export const MIN_FORECAST_DAYS = 14;

const HALF_LIFE_DAYS = 30;
const RIDGE = 8;
/** The mean error is around 35 min: finer steps would only flicker. */
const ROUND_MIN = 5;
/** Shorter than this before bed, or a longer nap, is a typing mistake. */
const MIN_AWAKE_BEFORE_BED = 30;
const MAX_NAP_MIN = 300;
const EARLIEST_BEDTIME = 17 * 60;

type Span = { start: number; end: number };

/** One usable past day, in minutes since its midnight (`bed` may exceed 1440). */
export type ForecastDay = { ago: number; wake: number; naps: Span[]; bed: number };

/** Keeps the days complete and plausible enough to learn from. */
export function forecastHistory(
  entries: NapEntry[],
  todayISO: string,
  beforeBedTargetFor: (e: NapEntry) => number
): ForecastDay[] {
  const days: ForecastDay[] = [];
  for (const e of entries) {
    if (typeof e.wakeTime !== 'string' || !isValidHHMM(e.wakeTime)) continue;
    const ago = Math.round((Date.parse(todayISO) - Date.parse(String(e.date))) / 86_400_000);
    if (!(ago > 0) || hasOpenNap(e)) continue;
    const naps = collectNaps(e).map((n) => ({ start: n.startMin, end: n.endMin }));
    if (naps.some((n) => n.end <= n.start || n.end - n.start > MAX_NAP_MIN)) continue;
    const awake = plausibleAwakeBeforeBed(e, beforeBedTargetFor(e));
    if (awake === null || awake < MIN_AWAKE_BEFORE_BED) continue;
    const bed = naps[naps.length - 1].end + awake;
    if (bed < EARLIEST_BEDTIME) continue;
    days.push({ ago, wake: parseHHMM(e.wakeTime), naps, bed });
  }
  return days;
}

function hasOpenNap(e: NapEntry): boolean {
  for (let i = 1; i <= 8; i++) if (e[`nap${i}Start`] && !e[`nap${i}End`]) return true;
  return false;
}

/** When the baby last woke up, as known at `at`. A nap under way counts up to `at`. */
function awakeSince(wake: number, naps: Span[], at: number): number {
  return naps.reduce((last, n) => (n.start < at ? Math.max(last, Math.min(n.end, at)) : last), wake);
}

/**
 * Bedtime forecast for today, or null when there is no wake-up time or not
 * enough history. `nowMin` is the time of day in the baby's timezone.
 */
export function forecastBedtime(
  history: ForecastDay[],
  today: { wake: string; naps: { start: string; end: string }[] },
  nowMin: number
): string | null {
  if (history.length < MIN_FORECAST_DAYS || !isValidHHMM(today.wake)) return null;

  const wake = parseHHMM(today.wake);
  const naps: Span[] = today.naps
    .filter((n) => isValidHHMM(n.start))
    .map((n) => ({ start: parseHHMM(n.start), end: isValidHHMM(n.end) ? parseHHMM(n.end) : Infinity }));
  // Times typed slightly ahead of the clock still count.
  const at = naps.reduce((t, n) => Math.max(t, n.start + 1, Number.isFinite(n.end) ? n.end : 0), Math.max(nowMin, wake));

  const rows = history.map((d) => ({
    weight: 0.5 ** (d.ago / HALF_LIFE_DAYS),
    since: awakeSince(d.wake, d.naps, at),
    wake: d.wake,
    bed: d.bed
  }));
  const total = rows.reduce((s, r) => s + r.weight, 0);
  const mean = (key: 'since' | 'wake' | 'bed') => rows.reduce((s, r) => s + r.weight * r[key], 0) / total;
  const since0 = mean('since');
  const wake0 = mean('wake');
  const bed0 = mean('bed');

  // Normal equations, features in hours; RIDGE pulls the slopes towards 0, so
  // a short history stays close to the average bedtime.
  let ss = RIDGE, ww = RIDGE, sw = 0, sb = 0, wb = 0;
  for (const r of rows) {
    const s = (r.since - since0) / 60;
    const w = (r.wake - wake0) / 60;
    const b = r.bed - bed0;
    ss += r.weight * s * s;
    ww += r.weight * w * w;
    sw += r.weight * s * w;
    sb += r.weight * s * b;
    wb += r.weight * w * b;
  }
  const det = ss * ww - sw * sw;
  const sinceSlope = (sb * ww - wb * sw) / det;
  const wakeSlope = (wb * ss - sb * sw) / det;

  // Never extrapolate beyond what past days have shown.
  const within = (v: number, key: 'since' | 'wake') =>
    Math.min(Math.max(...rows.map((r) => r[key])), Math.max(Math.min(...rows.map((r) => r[key])), v));
  const sinceToday = within(awakeSince(wake, naps, at), 'since');
  const wakeToday = within(wake, 'wake');

  const bed = bed0 + (sinceSlope * (sinceToday - since0) + wakeSlope * (wakeToday - wake0)) / 60;
  return formatHHMM(Math.round(bed / ROUND_MIN) * ROUND_MIN);
}
