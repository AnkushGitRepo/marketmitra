'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { isNextYear } from '@/lib/stock/finSeries';
import { describeChange, describePointChange, formatAxisTick, formatChartValue, niceScale, stackExtent } from '@/lib/stock/chartScale';
import type { ChartSeries, ChartSpec } from '@/lib/stock/finSeries';
import styles from './StatementChart.module.css';

const W = 600;
const H = 240;
const PAD_Y = 10;
const BAND_FILL = 0.7;
const TIP_FLIP_AT = 0.55;
const KEY_TIP_Y = 0.15;

interface Pointer {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

interface StatementChartProps {
  readonly spec: ChartSpec;
}

const unitOf = (s: ChartSeries, spec: ChartSpec) => s.unit ?? spec.unit;
const barColor = (s: ChartSeries, v: number) => (v < 0 && s.negativeColor ? s.negativeColor : s.color);
const numbers = (values: ChartSeries['values']) => values.filter((v): v is number => v !== null);

/** Splits a line into runs at the gaps, so a missing year breaks the line instead of dipping to zero. */
function runs(values: ChartSeries['values']): Array<Array<{ i: number; v: number }>> {
  const out: Array<Array<{ i: number; v: number }>> = [];
  let current: Array<{ i: number; v: number }> = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (current.length > 0) out.push(current);
      current = [];
    } else {
      current.push({ i, v });
    }
  });
  if (current.length > 0) out.push(current);
  return out;
}

function leftExtent(spec: ChartSpec, bars: readonly ChartSeries[], lines: readonly ChartSeries[]): { min: number | null; max: number | null } {
  const lineValues = lines.flatMap((s) => numbers(s.values));
  if (spec.layout === 'stacked') {
    const stack = stackExtent(bars.map((s) => s.values));
    return { min: Math.min(stack.min, ...lineValues), max: Math.max(stack.max, ...lineValues) };
  }
  const all = [...bars.flatMap((s) => numbers(s.values)), ...lineValues];
  return all.length === 0 ? { min: null, max: null } : { min: Math.min(...all), max: Math.max(...all) };
}

/** One statement chart: bars (grouped or stacked) and lines, a dashed zero line, a toggleable legend and a tooltip that follows the cursor. */
export function StatementChart({ spec }: StatementChartProps) {
  const count = spec.periods.length;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<Pointer | null>(null);
  const [keyIndex, setKeyIndex] = useState<number | null>(null);

  const bars = spec.bars.filter((s) => !hidden.has(s.name));
  const leftLines = spec.lines.filter((s) => !hidden.has(s.name) && s.axis !== 'right');
  const rightLines = spec.lines.filter((s) => !hidden.has(s.name) && s.axis === 'right');
  const { min, max } = leftExtent(spec, bars, leftLines);
  const scale = niceScale(min, max, { includeZero: bars.length > 0 || spec.zeroLine });
  const rightValues = rightLines.flatMap((s) => numbers(s.values));
  const rightScale = rightValues.length > 0 ? niceScale(Math.min(...rightValues), Math.max(...rightValues), { includeZero: true }) : null;
  const toY = (v: number, sc: { min: number; max: number }) => PAD_Y + (1 - (v - sc.min) / (sc.max - sc.min)) * (H - 2 * PAD_Y);
  const y = (v: number) => toY(v, scale);
  const band = W / count;
  const groupW = band * BAND_FILL;
  const centre = (i: number) => i * band + band / 2;
  const grouped = spec.layout === 'grouped';
  const barW = grouped ? groupW / Math.max(1, bars.length) : groupW;
  const zeroY = y(0);

  const active = hover?.index ?? keyIndex;
  const tip = hover ?? (keyIndex !== null ? { index: keyIndex, x: (centre(keyIndex) / W) * 100, y: KEY_TIP_Y * 100 } : null);

  const toggle = (name: string) =>
    setHidden((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else if (spec.bars.length + spec.lines.length - cur.size > 1) next.add(name);
      return next;
    });

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const index = Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count)));
    setKeyIndex(null);
    setHover({ index, x: ((e.clientX - box.left) / box.width) * 100, y: ((e.clientY - box.top) / box.height) * 100 });
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = keyIndex ?? count - 1;
    if (e.key === 'ArrowLeft') setKeyIndex(Math.max(0, from - 1));
    else if (e.key === 'ArrowRight') setKeyIndex(Math.min(count - 1, from + 1));
    else if (e.key === 'Escape') setKeyIndex(null);
    else return;
    setHover(null);
    e.preventDefault();
  };

  const stackedRects = spec.layout === 'stacked'
    ? spec.periods.flatMap((_, i) => {
        let up = 0;
        let down = 0;
        return bars.flatMap((s) => {
          const v = s.values[i] ?? null;
          if (v === null || v === 0) return [];
          const from = v >= 0 ? up : down;
          if (v >= 0) up = from + v;
          else down = from + v;
          return [{ key: `${s.name}-${i}`, x: centre(i) - groupW / 2, top: Math.min(y(from), y(from + v)), height: Math.abs(y(from) - y(from + v)), color: s.color }];
        });
      })
    : [];

  const columnTotal = active === null || spec.layout !== 'stacked' ? 0 : bars.reduce((sum, s) => sum + Math.max(0, s.values[active] ?? 0), 0);
  const rows = active === null ? [] : [...bars, ...spec.lines.filter((s) => !hidden.has(s.name))].map((s) => {
    const v = s.values[active] ?? null;
    const before = active > 0 ? (isNextYear(spec.periods[active - 1], spec.periods[active]) ? (s.values[active - 1] ?? null) : null) : s.prev;
    const change = unitOf(s, spec) === 'cr' ? describeChange(v, before, s.better) : describePointChange(v, before, s.better);
    const share = spec.layout === 'stacked' && v !== null && columnTotal > 0 ? (v / columnTotal) * 100 : null;
    return { s, v, change, share };
  });
  const summary = active === null ? '' : `${spec.periods[active]}: ${rows.map((r) => `${r.s.name} ${r.v === null ? 'not reported' : formatChartValue(r.v, unitOf(r.s, spec))}`).join(', ')}.`;

  return (
    <figure className={styles.figure}>
      <figcaption className={styles.title}>{spec.title}</figcaption>
      <ul className={styles.legend}>
        {[...spec.bars, ...spec.lines].map((s) => {
          const isLine = spec.lines.includes(s);
          const off = hidden.has(s.name);
          const swatch = s.negativeColor ? `linear-gradient(90deg, ${s.color} 50%, ${s.negativeColor} 50%)` : s.color;
          return (
            <li key={s.name}>
              <button type="button" className={`${styles.legendBtn} ${off ? styles.legendOff : ''}`} aria-pressed={!off} onClick={() => toggle(s.name)}>
                <span className={isLine ? styles.lineSwatch : styles.swatch} style={{ background: swatch }} aria-hidden="true" />
                {s.name}
              </button>
            </li>
          );
        })}
      </ul>
      <div className={styles.plot} tabIndex={0} role="group" aria-label={`${spec.title}. Use the left and right arrow keys to read each year.`} onKeyDown={onKey} onBlur={() => setKeyIndex(null)}>
        <div className={styles.canvas}>
          <div className={`${styles.frame} ${rightScale ? styles.frameRight : ''}`}>
            {scale.ticks.map((t) => (
              <span key={t} className={styles.axisLabel} style={{ top: `${(y(t) / H) * 100}%` }} aria-hidden="true">
                {formatAxisTick(t, spec.unit)}
              </span>
            ))}
            {rightScale?.ticks.map((t) => (
              <span key={`r${t}`} className={styles.axisLabelRight} style={{ top: `${(toY(t, rightScale) / H) * 100}%` }} aria-hidden="true">
                {formatAxisTick(t, 'pct')}
              </span>
            ))}
            <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} aria-hidden="true">
              {scale.ticks.map((t) => (
                <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className={styles.grid} />
              ))}
              {grouped &&
                bars.flatMap((s, si) =>
                  s.values.map((v, i) =>
                    v === null ? null : (
                      <rect key={`${s.name}-${i}`} x={centre(i) - groupW / 2 + si * barW} y={Math.min(y(v), zeroY)} width={Math.max(1, barW - 1)} height={Math.abs(y(v) - zeroY)} rx={1.5} style={{ fill: barColor(s, v) }} />
                    ),
                  ),
                )}
              {stackedRects.map((r) => (
                <rect key={r.key} x={r.x} y={r.top} width={groupW} height={Math.max(0, r.height)} style={{ fill: r.color }} />
              ))}
              {spec.zeroLine && scale.min < 0 && scale.max > 0 && <line x1={0} x2={W} y1={zeroY} y2={zeroY} className={styles.zero} />}
              {[...leftLines, ...rightLines].map((s) => {
                const sc = s.axis === 'right' && rightScale ? rightScale : scale;
                return (
                  <g key={s.name} style={{ color: s.color }}>
                    {runs(s.values).map((run) => (
                      <g key={run[0].i}>
                        {run.length > 1 && <polyline points={run.map((p) => `${centre(p.i)},${toY(p.v, sc)}`).join(' ')} className={styles.line} />}
                        {run.map((p) => (
                          <circle key={p.i} cx={centre(p.i)} cy={toY(p.v, sc)} r={3} className={styles.dot} />
                        ))}
                      </g>
                    ))}
                  </g>
                );
              })}
              {active !== null && <rect x={centre(active) - band / 2} y={0} width={band} height={H} className={styles.activeBand} />}
              {active !== null && <line x1={centre(active)} x2={centre(active)} y1={0} y2={H} className={styles.crosshair} />}
              <rect x={0} y={0} width={W} height={H} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
            </svg>
            {tip && (
              <div className={styles.tooltip} style={{ left: `${tip.x}%`, top: `${tip.y}%`, transform: `translate(${tip.x > TIP_FLIP_AT * 100 ? 'calc(-100% - 14px)' : '14px'}, -50%)` }} aria-hidden="true">
                <p className={styles.tipHead}>{spec.periods[tip.index]}</p>
                <ul className={styles.tipList}>
                  {rows.map(({ s, v, change, share }) => (
                    <li key={s.name}>
                      <span className={styles.dot2} style={{ background: v === null ? 'transparent' : barColor(s, v) }} />
                      <span className={styles.tipName}>{s.name}</span>
                      <span className={styles.tipValue}>{v === null ? 'not reported' : formatChartValue(v, unitOf(s, spec))}</span>
                      {share !== null && <span className={styles.share}>{share.toFixed(1)}% of total</span>}
                      {change && <span className={`${styles.change} ${styles[`tone_${change.tone}`]}`}>{change.text}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className={`${styles.ticks} ${rightScale ? styles.ticksRight : ''}`} aria-hidden="true">
            {spec.periods.map((p, i) => (
              <span key={p} className={`${styles.tick} ${i === active ? styles.tickActive : ''}`} style={{ left: `${(centre(i) / W) * 100}%` }}>
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className={styles.srOnly} aria-live="polite">
        {summary}
      </p>
    </figure>
  );
}
