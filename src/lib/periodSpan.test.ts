import { describe, expect, it } from 'vitest';
import { isHalfYearly, rowQuartersBefore, spansYears, unbrokenQuarters } from './periodSpan';

describe('spansYears', () => {
  it('is true only for the same month exactly that many years later', () => {
    expect(spansYears('2022-03-31', '2025-03-31', 3)).toBe(true);
    expect(spansYears('2024-02-29', '2025-02-28', 1)).toBe(true);
    expect(spansYears('2022-06-30', '2025-03-31', 3)).toBe(false);
    expect(spansYears('2021-03-31', '2025-03-31', 3)).toBe(false);
  });
});

describe('calendar quarters', () => {
  const date = (d: string) => d;

  it('finds the row a number of quarters before the newest, whatever else is missing', () => {
    const dates = ['2025-03-31', '2026-03-31', '2025-12-31'];
    expect(rowQuartersBefore(dates, date, 1)).toBe('2025-12-31');
    expect(rowQuartersBefore(dates, date, 4)).toBe('2025-03-31');
    expect(rowQuartersBefore(dates, date, 2)).toBeUndefined();
    expect(rowQuartersBefore([], date, 1)).toBeUndefined();
  });

  it('keeps one row per quarter, newest first, up to the first missing quarter', () => {
    const dates = ['2025-06-30', '2026-03-31', '2025-12-31', '2026-02-15'];
    expect(unbrokenQuarters(dates, date)).toEqual(['2026-03-31', '2025-12-31']);
  });

  it('takes a history filed every six months as consecutive, up to a missing filing', () => {
    const dates = ['2026-03-31', '2025-09-30', '2025-03-31', '2024-03-31', '2023-09-30'];
    expect(isHalfYearly(dates, date)).toBe(true);
    expect(unbrokenQuarters(dates, date)).toEqual(['2026-03-31', '2025-09-30', '2025-03-31']);
  });

  it('keeps a six-month step a gap when the history is otherwise quarterly', () => {
    const dates = ['2026-09-30', '2026-03-31', '2025-12-31'];
    expect(isHalfYearly(dates, date)).toBe(false);
    expect(unbrokenQuarters(dates, date)).toEqual(['2026-09-30']);
  });

  it('does not call a single row or yearly rows half-yearly', () => {
    expect(isHalfYearly(['2026-03-31'], date)).toBe(false);
    expect(isHalfYearly(['2026-03-31', '2025-03-31'], date)).toBe(false);
  });
});
