import { describe, expect, it } from 'vitest';
import { computeMetrics, type DayPoint, type LiveQuote } from './metrics';

const now = new Date('2027-03-15T10:00:00Z');
const day = (date: string, close: number, volume = 100): DayPoint => ({ date, close, volume });
const live: LiveQuote = { price: 120, changePct: 2, volume: 300, high: 125, low: 100, marketCap: 5000, sessionDate: '2027-03-15' };

describe('computeMetrics', () => {
  const history = [day('2027-03-15', 120, 300), day('2027-03-08', 100), day('2027-02-12', 96), day('2026-12-31', 80), day('2026-03-16', 60)];
  const m = computeMetrics(live, history, null, now);

  it('measures performance from the last close on or before each starting date', () => {
    expect(m.perfW).toBeCloseTo(20);
    expect(m.perfM).toBeCloseTo(25);
    expect(m.perfYtd).toBeCloseTo(50);
  });

  it('accepts a history that starts within a week of the period', () => {
    expect(m.perfY).toBeCloseTo(100);
  });

  it('leaves a period blank when the history does not reach it', () => {
    expect(computeMetrics(live, [day('2027-03-08', 100)], null, now).perf6m).toBeNull();
  });

  it('works out volume, turnover, relative volume and day range', () => {
    expect(m.volume1d).toBe(300);
    expect(m.turnover1d).toBe(36000);
    expect(m.relVolume).toBeCloseTo(3);
    expect(m.volatilityD).toBeCloseTo(25);
  });

  it('ignores a history that stopped updating', () => {
    const old = computeMetrics(live, [day('2027-01-15', 100), day('2027-01-08', 90)], null, now);
    expect([old.perfW, old.perfM, old.volume1w]).toEqual([null, null, null]);
  });

  it('does not call a day-old listing a week of performance', () => {
    expect(computeMetrics(live, [day('2027-03-12', 100)], null, now).perfW).toBeNull();
  });

  it('leaves the quoted session out of usual volume', () => {
    const weekend = computeMetrics({ ...live, sessionDate: '2027-03-12' }, [day('2027-03-12', 110, 300), day('2027-03-11', 100, 100)], null, now);
    expect(weekend.relVolume).toBeCloseTo(3);
  });

  it('measures 1h and 4h in trading time from 15-minute closes', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    const m15 = computeMetrics(live, history, null, now, closes);
    expect(m15.change1h).toBeCloseTo((120 / 115 - 1) * 100);
    expect(m15.change4h).toBeCloseTo((120 / 103 - 1) * 100);
  });

  it('leaves them blank without enough candles', () => {
    const few = computeMetrics(live, history, null, now, [100, 101]);
    expect([few.change1h, few.change4h]).toEqual([null, null]);
  });

  it('values a holding only when a quantity is given', () => {
    expect(m.value).toBeNull();
    expect(computeMetrics(live, history, 10, now).value).toBe(1200);
  });

  it('gives nulls, not zeros, with nothing to go on', () => {
    const empty = computeMetrics({ price: 10, changePct: null, volume: null, high: null, low: null, marketCap: null, sessionDate: null }, [], null, now);
    expect([empty.changeD, empty.volume1w, empty.turnover1m, empty.relVolume, empty.volatilityD, empty.perfW]).toEqual([null, null, null, null, null, null]);
  });
});
