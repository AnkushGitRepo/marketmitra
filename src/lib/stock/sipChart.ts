// SVG chart geometry for the dual-layer Stock SIP chart (left axis: corpus/invested/benchmark ₹;
// independent right axis: split-adjusted stock price ₹). Pure, no DOM.

import { niceTicks } from '@/lib/dashboard/chartGeometry';
import type { StockSipPoint } from './sip';

export interface StockSipMark extends StockSipPoint {
  readonly x: number;
  readonly corpusY: number;
  readonly investedY: number;
  readonly benchmarkY: number | null;
  readonly priceY: number;
}

export interface StockSipChartGeometry {
  readonly marks: readonly StockSipMark[];
  readonly corpusPath: string;
  readonly corpusAreaPath: string;
  readonly investedPath: string;
  readonly benchmarkPath: string | null;
  readonly pricePath: string | null;
  readonly leftTicks: readonly number[];
  readonly leftMax: number;
  readonly priceTicks: readonly number[];
  readonly priceDomain: { readonly min: number; readonly max: number };
  readonly baselineY: number;
}

export interface StockSipChartConfig {
  readonly width?: number;
  readonly height?: number;
  readonly padTop?: number;
  readonly padBottom?: number;
  readonly padLeft?: number;
  readonly padRight?: number;
  readonly showBenchmark?: boolean;
  readonly showPrice?: boolean;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function buildStockSipChart(
  points: readonly StockSipPoint[],
  config: StockSipChartConfig = {},
): StockSipChartGeometry | null {
  if (points.length < 2) return null;

  const width = config.width ?? 760;
  const height = config.height ?? 300;
  const padTop = config.padTop ?? 20;
  const padBottom = config.padBottom ?? 28;
  const padLeft = config.padLeft ?? 76;
  const padRight = config.padRight ?? (config.showPrice ? 66 : 20);
  const showBenchmark = config.showBenchmark ?? true;
  const showPrice = config.showPrice ?? false;

  const leftValues = points.flatMap((p) => {
    const vals = [p.corpusValue, p.invested];
    if (showBenchmark && p.benchmarkCorpusValue !== null) vals.push(p.benchmarkCorpusValue);
    return vals;
  });
  const rawLeftMax = Math.max(...leftValues, 0);
  if (!(rawLeftMax > 0)) return null;

  const rawLeftTicks = niceTicks(0, rawLeftMax, 4);
  const leftMax = Math.max(rawLeftMax, rawLeftTicks[rawLeftTicks.length - 1] ?? rawLeftMax);
  const leftTicks = rawLeftTicks.filter((t) => t > 0 && t <= leftMax);

  const prices = points.map((p) => p.stockPrice);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const priceSpan = maxPrice - minPrice;
  const priceTicks = niceTicks(minPrice, maxPrice, 4);

  const innerW = Math.max(width - padLeft - padRight, 1);
  const innerH = Math.max(height - padTop - padBottom, 1);
  const baselineY = padTop + innerH;

  const yLeft = (amount: number): number => padTop + (1 - amount / leftMax) * innerH;
  const yRight = (price: number): number =>
    priceSpan === 0 ? padTop + innerH / 2 : padTop + (1 - (price - minPrice) / priceSpan) * innerH;

  const marks: StockSipMark[] = points.map((p, i) => ({
    ...p,
    x: padLeft + (i / (points.length - 1)) * innerW,
    corpusY: yLeft(p.corpusValue),
    investedY: yLeft(p.invested),
    benchmarkY: showBenchmark && p.benchmarkCorpusValue !== null ? yLeft(p.benchmarkCorpusValue) : null,
    priceY: yRight(p.stockPrice),
  }));

  const corpusPath = marks
    .map((m, i) => `${i === 0 ? 'M' : 'L'}${r2(m.x)},${r2(m.corpusY)}`)
    .join(' ');
  const firstMark = marks[0] as StockSipMark;
  const lastMark = marks[marks.length - 1] as StockSipMark;
  const corpusAreaPath = `${corpusPath} L${r2(lastMark.x)},${r2(baselineY)} L${r2(firstMark.x)},${r2(baselineY)} Z`;

  // Stepped path for Cumulative Invested Capital: horizontal to next x, then vertical step to next investedY.
  const investedSegments = [`M${r2(firstMark.x)},${r2(firstMark.investedY)}`];
  for (let i = 1; i < marks.length; i++) {
    const m = marks[i] as StockSipMark;
    investedSegments.push(`H${r2(m.x)} V${r2(m.investedY)}`);
  }
  const investedPath = investedSegments.join(' ');

  const benchMarks = showBenchmark ? marks.filter((m): m is StockSipMark & { benchmarkY: number } => m.benchmarkY !== null) : [];
  const benchmarkPath =
    benchMarks.length >= 2 && benchMarks.length === marks.length
      ? benchMarks.map((m, i) => `${i === 0 ? 'M' : 'L'}${r2(m.x)},${r2(m.benchmarkY)}`).join(' ')
      : null;

  const pricePath = showPrice
    ? marks.map((m, i) => `${i === 0 ? 'M' : 'L'}${r2(m.x)},${r2(m.priceY)}`).join(' ')
    : null;

  return {
    marks,
    corpusPath,
    corpusAreaPath,
    investedPath,
    benchmarkPath,
    pricePath,
    leftTicks,
    leftMax,
    priceTicks,
    priceDomain: { min: minPrice, max: maxPrice },
    baselineY,
  };
}
