import { describe, it, expect } from 'vitest';
import { forecastBedtime, forecastHistory, MIN_FORECAST_DAYS, type ForecastDay } from '../../src/lib/bedtime-forecast';
import { parseHHMM } from '../../src/lib/time';

const iso = (ago: number) => new Date(Date.UTC(2026, 11, 26 - ago)).toISOString().slice(0, 10);
const entry = (ago: number, over: Record<string, unknown> = {}) => ({
  date: iso(ago), wakeTime: '07:00', nap1Start: '12:00', nap1End: '14:00', bedtime: '19:30', ...over
});
const learn = (entries: Record<string, unknown>[]) => forecastHistory(entries, iso(0), () => 300);
const days = (n: number, make: (i: number) => Partial<ForecastDay> = () => ({})): ForecastDay[] =>
  Array.from({ length: n }, (_, i) => ({ ago: i + 1, wake: 420, naps: [{ start: 720, end: 840 }], bed: 1170, ...make(i) }));

describe('forecastHistory', () => {
  it('converts a complete day', () => {
    expect(learn([entry(3)])).toEqual([{ ago: 3, wake: 420, naps: [{ start: 720, end: 840 }], bed: 1170 }]);
  });

  it('skips days it cannot learn from', () => {
    expect(learn([
      entry(1, { wakeTime: null }),
      entry(2, { bedtime: null }),
      entry(3, { nap1Start: null, nap1End: null }),
      entry(4, { nap2Start: '16:00' }), // never ended
      entry(5, { nap1Start: '10:30', nap1End: '19:18', bedtime: '20:00' }), // 9 h nap
      entry(6, { bedtime: '14:10' }), // right after the nap
      entry(7, { bedtime: '13:00' }), // before the nap ended
      entry(0)
    ])).toEqual([]);
  });

  it('keeps a bedtime past midnight on the same axis', () => {
    expect(learn([entry(1, { nap1Start: '19:30', nap1End: '20:30', bedtime: '00:15' })])[0].bed).toBe(1455);
  });
});

describe('forecastBedtime', () => {
  const today = { wake: '07:00', naps: [{ start: '12:00', end: '14:00' }] };

  it('needs enough history and a wake-up time', () => {
    expect(forecastBedtime(days(MIN_FORECAST_DAYS - 1), today, 1000)).toBeNull();
    expect(forecastBedtime(days(30), { wake: '', naps: [] }, 1000)).toBeNull();
  });

  it('returns the habitual bedtime for an ordinary day', () => {
    expect(forecastBedtime(days(30), today, 1000)).toBe('19:30');
  });

  // Naps ending 14:00-16:00, bedtime 5 h 30 after the end.
  const lateNaps = days(40, (i) => {
    const end = 840 + (i % 5) * 30;
    return { naps: [{ start: end - 60, end }], bed: end + 330 };
  });

  it('moves later after a late last nap', () => {
    const early = forecastBedtime(lateNaps, { wake: '07:00', naps: [{ start: '13:00', end: '14:00' }] }, 1080)!;
    const late = forecastBedtime(lateNaps, { wake: '07:00', naps: [{ start: '15:00', end: '16:00' }] }, 1080)!;
    expect(parseHHMM(late) - parseHHMM(early)).toBeGreaterThan(45);
  });

  it('does not extrapolate past what was seen', () => {
    const at = (start: string, end: string) => forecastBedtime(lateNaps, { wake: '07:00', naps: [{ start, end }] }, 1140);
    expect(at('17:00', '18:30')).toBe(at('15:00', '16:00'));
  });

  it('does not read a morning nap as the last one while others usually follow', () => {
    const twoNaps = days(30, (i) => ({
      naps: [{ start: 540, end: 600 }, { start: 840, end: 900 + (i % 3) * 20 }],
      bed: 1200 + (i % 3) * 20
    }));
    const t = forecastBedtime(twoNaps, { wake: '07:00', naps: [{ start: '09:00', end: '10:00' }] }, 660)!;
    expect(Math.abs(parseHHMM(t) - 1220)).toBeLessThanOrEqual(5);
  });

  it('gives more weight to recent days', () => {
    const shifted = days(60, (i) => ({ bed: i < 30 ? 1140 : 1260 }));
    expect(parseHHMM(forecastBedtime(shifted, today, 1000)!)).toBeLessThan(1200);
  });

  it('handles a nap in progress', () => {
    expect(forecastBedtime(lateNaps, { wake: '07:00', naps: [{ start: '15:00', end: '' }] }, 930)).toMatch(/^\d\d:\d\d$/);
  });
});
