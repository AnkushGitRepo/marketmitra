// Axis scale and number formatting for the statement charts (#636). Pure.

import type { ChartUnit } from './finSeries';

export interface Scale {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
}

const TARGET_TICKS = 4;
const FLAT_PAD = 1;
// A range a hair over a round number (floating-point noise) must not jump to the next step.
const FRACTION_TOLERANCE = 1e-9;

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power - FRACTION_TOLERANCE;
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
  const start = Math.floor(lo / step + FRACTION_TOLERANCE) * step;
  const end = Math.ceil(hi / step - FRACTION_TOLERANCE) * step;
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

const THOUSAND = 1000;
const LAKH = 100000;

/** A short axis label, in Indian units: `₹2k Cr`, `₹1.5L Cr`, `₹500 Cr`, `−₹4k Cr`, `25%`. Zero is a bare 0. */
export function formatAxisTick(value: number, unit: ChartUnit): string {
  const sign = value < 0 ? '−' : '';
  const abs = Math.abs(value);
  if (unit === 'pct') return `${sign}${abs}%`;
  if (abs === 0) return '0';
  if (abs >= LAKH) return `${sign}₹${Number((abs / LAKH).toFixed(1))}L Cr`;
  if (abs >= THOUSAND) return `${sign}₹${Number((abs / THOUSAND).toFixed(1))}k Cr`;
  return `${sign}₹${abs} Cr`;
}

export type Better = 'up' | 'down' | 'none';
export type ChangeTone = 'gain' | 'loss' | 'flat';
export interface Change {
  readonly text: string;
  readonly tone: ChangeTone;
}

/**
 * The change on the year before, in words: a signed percentage with a glyph, or "Turned positive" / "Turned negative" across zero
 * (a percentage there would mislead). `better` says whether a rise is good news (profit), bad (borrowings) or neither (a cash-flow
 * line), which sets the tone. Null when there is nothing to compare with.
 */
export function describeChange(current: number | null, previous: number | null, better: Better): Change | null {
  if (current === null || previous === null || previous === 0) return null;
  const toneFor = (up: boolean): ChangeTone => (better === 'none' ? 'flat' : up === (better === 'up') ? 'gain' : 'loss');
  if (previous < 0 && current > 0) return { text: 'Turned positive', tone: toneFor(true) };
  if (previous > 0 && current < 0) return { text: 'Turned negative', tone: toneFor(false) };
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const rounded = Math.round(Math.abs(pct));
  if (rounded === 0) return { text: '0%', tone: 'flat' };
  return pct < 0 ? { text: `▼ −${rounded}%`, tone: toneFor(false) } : { text: `▲ +${rounded}%`, tone: toneFor(true) };
}

/** A margin's change on the year before in percentage points (`▲ +1.4 pp`); a percent of a percent would mislead. */
export function describePointChange(current: number | null, previous: number | null, better: Better): Change | null {
  if (current === null || previous === null) return null;
  const diff = current - previous;
  const rounded = Math.round(Math.abs(diff) * 10) / 10;
  if (rounded === 0) return { text: '0.0 pp', tone: 'flat' };
  const up = diff > 0;
  const tone: ChangeTone = better === 'none' ? 'flat' : up === (better === 'up') ? 'gain' : 'loss';
  return { text: `${up ? '▲ +' : '▼ −'}${rounded.toFixed(1)} pp`, tone };
}
