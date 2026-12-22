'use client';

import { useState, type KeyboardEvent } from 'react';
import { formatChartValue, formatYoy, niceScale, stackExtent } from '@/lib/stock/chartScale';
import { yoyPct, type ChartSeries, type ChartSpec } from '@/lib/stock/finSeries';
import styles from './StatementChart.module.css';

const W = 600;
const H = 240;
const PAD_TOP = 10;
const PAD_BOTTOM = 10;
const BAND_FILL = 0.7;

interface StatementChartProps {
  readonly spec: ChartSpec;
}

function extent(spec: ChartSpec): { min: number | null; max: number | null } {
  const lineValues = spec.lines.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const barValues = spec.bars.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (spec.layout === 'stacked') {
    const stack = stackExtent(spec.bars.map((s) => s.values));
    return { min: Math.min(stack.min, ...lineValues), max: Math.max(stack.max, ...lineValues) };
  }
  const all = [...barValues, ...lineValues];
  return all.length === 0 ? { min: null, max: null } : { min: Math.min(...all), max: Math.max(...all) };
}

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

/** One statement chart: bars (grouped or stacked), optional lines, a dashed zero line, and a readout of the chosen year with its change on the year before. */
export function StatementChart({ spec }: StatementChartProps) {
  const count = spec.periods.length;
  const [picked, setPicked] = useState<number | null>(null);
  const active = picked !== null && picked < count ? picked : count - 1;
  const { min, max } = extent(spec);
  const scale = niceScale(min, max, { includeZero: spec.bars.length > 0 || spec.zeroLine });
  const y = (v: number) => PAD_TOP + (1 - (v - scale.min) / (scale.max - scale.min)) * (H - PAD_TOP - PAD_BOTTOM);
  const band = W / count;
  const groupW = band * BAND_FILL;
  const centre = (i: number) => i * band + band / 2;
  const grouped = spec.layout === 'grouped';
  const barW = grouped ? groupW / Math.max(1, spec.bars.length) : groupW;
  const zeroY = y(0);
  const series = [...spec.bars, ...spec.lines];

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') setPicked(Math.max(0, active - 1));
    else if (e.key === 'ArrowRight') setPicked(Math.min(count - 1, active + 1));
    else return;
    e.preventDefault();
  };

  const stackedRects = spec.layout === 'stacked'
    ? spec.periods.flatMap((_, i) => {
        let up = 0;
        let down = 0;
        return spec.bars.flatMap((s) => {
          const v = s.values[i] ?? null;
          if (v === null || v === 0) return [];
          const from = v >= 0 ? up : down;
          const to = from + v;
          if (v >= 0) up = to;
          else down = to;
          return [{ key: `${s.name}-${i}`, x: centre(i) - groupW / 2, top: Math.min(y(from), y(to)), height: Math.abs(y(from) - y(to)), color: s.color }];
        });
      })
    : [];

  return (
    <figure className={styles.figure}>
      <figcaption className={styles.title}>{spec.title}</figcaption>
      <ul className={styles.legend}>
        {spec.bars.map((s) => (
          <li key={s.name}>
            <span className={styles.swatch} style={{ background: s.color }} aria-hidden="true" />
            {s.name}
          </li>
        ))}
        {spec.lines.map((s) => (
          <li key={s.name}>
            <span className={styles.lineSwatch} style={{ background: s.color }} aria-hidden="true" />
            {s.name} (line)
          </li>
        ))}
      </ul>
      <div className={styles.plot} tabIndex={0} role="group" aria-label={`${spec.title}. Use the left and right arrow keys to read each year.`} onKeyDown={onKey}>
        <div className={styles.canvas}>
          <div className={styles.frame}>
            {scale.ticks.map((t) => (
              <span key={t} className={styles.axisLabel} style={{ top: `${(y(t) / H) * 100}%` }} aria-hidden="true">
                {spec.unit === 'pct' ? `${t}%` : t.toLocaleString('en-IN')}
              </span>
            ))}
          <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} aria-hidden="true">
            {scale.ticks.map((t) => (
              <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className={styles.grid} />
            ))}
            <rect x={active * band} y={0} width={band} height={H} className={styles.activeBand} />
            {grouped &&
              spec.bars.flatMap((s, si) =>
                s.values.map((v, i) =>
                  v === null ? null : (
                    <rect key={`${s.name}-${i}`} x={centre(i) - groupW / 2 + si * barW} y={Math.min(y(v), zeroY)} width={Math.max(1, barW - 1)} height={Math.abs(y(v) - zeroY)} rx={1.5} style={{ fill: s.color }} />
                  ),
                ),
              )}
            {stackedRects.map((r) => (
              <rect key={r.key} x={r.x} y={r.top} width={groupW} height={Math.max(0, r.height)} style={{ fill: r.color }} />
            ))}
            {spec.zeroLine && scale.min < 0 && scale.max > 0 && <line x1={0} x2={W} y1={zeroY} y2={zeroY} className={styles.zero} />}
            {spec.lines.map((s) => (
              <g key={s.name} style={{ color: s.color }}>
                {runs(s.values).map((run) => (
                  <g key={run[0].i}>
                    {run.length > 1 && <polyline points={run.map((p) => `${centre(p.i)},${y(p.v)}`).join(' ')} className={styles.line} />}
                    {run.map((p) => (
                      <circle key={p.i} cx={centre(p.i)} cy={y(p.v)} r={3} className={styles.dot} />
                    ))}
                  </g>
                ))}
              </g>
            ))}
            {spec.periods.map((p, i) => (
              <rect key={p} x={i * band} y={0} width={band} height={H} fill="transparent" onMouseEnter={() => setPicked(i)} onClick={() => setPicked(i)} />
            ))}
          </svg>
          </div>
          <div className={styles.ticks} aria-hidden="true">
            {spec.periods.map((p, i) => (
              <span key={p} className={`${styles.tick} ${i === active ? styles.tickActive : ''}`} style={{ left: `${(centre(i) / W) * 100}%` }}>
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.readout} aria-live="polite">
        <p className={styles.readoutHead}>{spec.periods[active]}</p>
        <ul className={styles.readoutList}>
          {series.map((s) => {
            const now = s.values[active] ?? null;
            const change = spec.unit === 'cr' ? formatYoy(yoyPct(now, active > 0 ? (s.values[active - 1] ?? null) : null)) : '';
            return (
              <li key={s.name}>
                <span className={styles.readoutName}>{s.name}</span> {formatChartValue(now, spec.unit)}
                {change && <span className={styles.change}> {change}</span>}
                {now === null && <span className={styles.change}> not reported</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </figure>
  );
}
