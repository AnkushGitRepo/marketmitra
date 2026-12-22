// Axis scale and number formatting for the statement charts (#636). Pure.

import type { ChartUnit } from './finSeries';

export interface Scale {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
}

const TARGET_TICKS = 4;
const FLAT_PAD = 1;

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** Tidy axis limits and ticks around [min, max]. Null (no data) gives a small default range. */
export function niceScale(min: number | null, max: number | null, opts: { includeZero: boolean }): Scale {
  let lo = min ?? 0;
  let hi = max ?? 1;
  if (opts.includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (hi - lo === 0) {
    lo -= FLAT_PAD;
    hi += FLAT_PAD;
  }
  const step = niceStep((hi - lo) / TARGET_TICKS);
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = start; t <= end + step / 2; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  return { min: start, max: end, ticks };
}

/** The lowest and highest value of stacked bars: positives pile up, negatives pile down, gaps are skipped. */
export function stackExtent(series: ReadonlyArray<ReadonlyArray<number | null>>): { min: number; max: number } {
  const length = Math.max(0, ...series.map((s) => s.length));
  let min = 0;
  let max = 0;
  for (let i = 0; i < length; i++) {
    let up = 0;
    let down = 0;
    for (const s of series) {
      const v = s[i] ?? null;
      if (v === null) continue;
      if (v >= 0) up += v;
      else down += v;
    }
    max = Math.max(max, up);
    min = Math.min(min, down);
  }
  return { min, max };
}

export function formatChartValue(value: number | null, unit: ChartUnit): string {
  if (value === null) return '—';
  if (unit === 'pct') return `${value.toFixed(1).replace('-', '−')}%`;
  const abs = Math.abs(value);
  const text = abs.toLocaleString('en-IN', { maximumFractionDigits: abs >= 100 ? 0 : 1 });
  return `${value < 0 ? '−' : ''}₹${text} Cr`;
}

/** A year-on-year change with a sign and a glyph. Empty when there is nothing to compare. */
export function formatYoy(pct: number | null): string {
  if (pct === null) return '';
  const rounded = Math.round(Math.abs(pct));
  return pct < 0 ? `▼ −${rounded}%` : `▲ +${rounded}%`;
}
