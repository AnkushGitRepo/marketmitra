'use client';

import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ChartArea, ChartReveal } from '@/components/funds/ChartMotion';
import { useCountUp } from '@/components/funds/useCountUp';
import { compactInr } from '@/lib/dashboard/chartGeometry';
import { formatInr } from '@/lib/dashboard/format';
import { useMask } from '@/lib/dashboard/MaskContext';
import { formatDate, formatPercent } from '@/lib/funds/format';
import { parseCustomAmount } from '@/lib/funds/sip';
import {
  STOCK_SIP_AMOUNTS,
  STOCK_SIP_FREQUENCIES,
  STOCK_SIP_STEP_UPS,
  STOCK_SIP_YEARS,
  simulateStockSip,
  type StockPricePoint,
  type StockSipFrequency,
} from '@/lib/stock/sip';
import { buildStockSipChart, type StockSipMark } from '@/lib/stock/sipChart';
import styles from './StockSipSimulator.module.css';

const WIDTH = 760;
const HEIGHT = 300;
const PAD_TOP = 20;
const PAD_BOTTOM = 28;
const PAD_LEFT = 76;
const CUSTOM_DEBOUNCE_MS = 250;

interface SipHistoryApiEnvelope {
  success: boolean;
  data: {
    symbol: string;
    resolvedSymbol: string;
    points: StockPricePoint[];
    benchmark: StockPricePoint[];
  } | null;
  error: string | null;
}

const rupeesWhole = (n: number, masked = false): string => formatInr(n, 0, masked);

export function StockSipSimulator({ symbol }: { readonly symbol: string }) {
  const { masked } = useMask();
  const [points, setPoints] = useState<readonly StockPricePoint[] | null>(null);
  const [benchmark, setBenchmark] = useState<readonly StockPricePoint[]>([]);
  const [failed, setFailed] = useState(false);

  const [preset, setPreset] = useState<number>(5_000);
  const [customText, setCustomText] = useState('');
  const [custom, setCustom] = useState<number | null>(null);
  const [years, setYears] = useState<number>(5);
  const [frequency, setFrequency] = useState<StockSipFrequency>('monthly');
  const [stepUpPct, setStepUpPct] = useState<number>(0);
  const [showBenchmark, setShowBenchmark] = useState(true);
  const [showPrice, setShowPrice] = useState(false);
  const [hover, setHover] = useState<StockSipMark | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/stock/${encodeURIComponent(symbol)}/sip-history`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as SipHistoryApiEnvelope;
        if (!payload.success || !payload.data) throw new Error(payload.error ?? 'unexpected response');
        setPoints(payload.data.points);
        setBenchmark(payload.data.benchmark);

        // If a recently listed stock has < 5Y history, pick the longest available preset automatically.
        const pts = payload.data.points;
        if (pts.length >= 2) {
          const test5 = simulateStockSip(pts, { amount: 5_000, years: 5, frequency: 'monthly', stepUpPct: 0 });
          if (!test5) {
            const fallback = [3, 1].find(
              (y) => simulateStockSip(pts, { amount: 5_000, years: y, frequency: 'monthly', stepUpPct: 0 }) !== null,
            );
            if (fallback) setYears(fallback);
          }
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [symbol]);

  const typed = useMemo(() => parseCustomAmount(customText), [customText]);
  useEffect(() => {
    if (typed.kind === 'invalid') return;
    const timer = setTimeout(() => setCustom(typed.kind === 'ok' ? typed.value : null), CUSTOM_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const amount = custom ?? preset;

  const supportedYears = useMemo(() => {
    if (!points) return new Set<number>(STOCK_SIP_YEARS);
    return new Set(
      STOCK_SIP_YEARS.filter(
        (y) => simulateStockSip(points, { amount: 5_000, years: y, frequency: 'monthly', stepUpPct: 0 }) !== null,
      ),
    );
  }, [points]);

  const result = useMemo(
    () =>
      points
        ? simulateStockSip(points, { amount, years, frequency, stepUpPct }, benchmark)
        : null,
    [points, amount, years, frequency, stepUpPct, benchmark],
  );

  const hasBenchmark = Boolean(result && result.benchmarkValue !== null);
  const padRight = showPrice ? 66 : 20;

  const chart = useMemo(
    () =>
      result
        ? buildStockSipChart(result.points, {
            width: WIDTH,
            height: HEIGHT,
            padTop: PAD_TOP,
            padBottom: PAD_BOTTOM,
            padLeft: PAD_LEFT,
            padRight,
            showBenchmark: showBenchmark && hasBenchmark,
            showPrice,
          })
        : null,
    [result, padRight, showBenchmark, hasBenchmark, showPrice],
  );

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!chart || !box || box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const nearest = chart.marks.reduce(
      (best, m) => (Math.abs(m.x - x) < Math.abs(best.x - x) ? m : best),
      chart.marks[0] as StockSipMark,
    );
    setHover(nearest);
  };

  const shown = hover ?? chart?.marks[chart.marks.length - 1] ?? null;

  const investedShown = useCountUp(result?.invested ?? null);
  const valueShown = useCountUp(result?.value ?? null);
  const xirrShown = useCountUp(result?.xirr ?? null);
  const sharesShown = useCountUp(result?.shares ?? null);

  const xirrPositive = (result?.xirr ?? 0) >= 0;

  return (
    <section className={styles.card} aria-label={`${symbol} SIP simulator`}>
      <div className={styles.controls}>
        <div className={styles.group} role="group" aria-label="Installment amount">
          <span className={styles.groupLabel}>Amount</span>
          {STOCK_SIP_AMOUNTS.map((a) => {
            const selected = customText.trim() === '' && a === preset;
            return (
              <button
                key={a}
                type="button"
                className={`${styles.pill} ${selected ? styles.active : ''}`}
                aria-pressed={selected}
                onClick={() => {
                  setPreset(a);
                  setCustomText('');
                  setCustom(null);
                }}
              >
                {rupeesWhole(a)}
              </button>
            );
          })}
          <label
            className={`${styles.custom} ${
              customText.trim() !== '' ? (typed.kind === 'invalid' ? styles.customInvalid : styles.customActive) : ''
            }`}
          >
            <span aria-hidden="true">₹</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className={styles.customInput}
              placeholder="Other"
              aria-label="Custom installment amount in rupees"
              aria-invalid={typed.kind === 'invalid'}
              aria-describedby={typed.kind === 'invalid' ? 'stock-sip-custom-hint' : undefined}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
            />
          </label>
        </div>

        <div className={styles.group} role="group" aria-label="Tenure">
          <span className={styles.groupLabel}>Tenure</span>
          {STOCK_SIP_YEARS.map((y) => {
            const disabled = points !== null && !supportedYears.has(y);
            return (
              <button
                key={y}
                type="button"
                disabled={disabled}
                title={disabled ? `Not enough listing history for ${y}Y` : undefined}
                className={`${styles.pill} ${y === years ? styles.active : ''}`}
                aria-pressed={y === years}
                onClick={() => {
                  setHover(null);
                  setYears(y);
                }}
              >
                {y}Y
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.controls}>
        <div className={styles.group} role="group" aria-label="Frequency">
          <span className={styles.groupLabel}>Frequency</span>
          {STOCK_SIP_FREQUENCIES.map((freq) => (
            <button
              key={freq}
              type="button"
              className={`${styles.pill} ${freq === frequency ? styles.active : ''}`}
              aria-pressed={freq === frequency}
              onClick={() => {
                setHover(null);
                setFrequency(freq);
              }}
            >
              {freq === 'monthly' ? 'Monthly' : 'Weekly'}
            </button>
          ))}
        </div>

        <div className={styles.group} role="group" aria-label="Annual step-up">
          <span className={styles.groupLabel}>Step-up</span>
          {STOCK_SIP_STEP_UPS.map((pct) => (
            <button
              key={pct}
              type="button"
              className={`${styles.pill} ${pct === stepUpPct ? styles.active : ''}`}
              aria-pressed={pct === stepUpPct}
              onClick={() => {
                setHover(null);
                setStepUpPct(pct);
              }}
            >
              {pct === 0 ? 'None' : `+${pct}%/yr`}
            </button>
          ))}
        </div>

        <div className={styles.toggles}>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={showBenchmark && hasBenchmark}
              disabled={!hasBenchmark}
              onChange={(e) => setShowBenchmark(e.target.checked)}
            />
            vs Nifty 50 SIP
          </label>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={showPrice}
              onChange={(e) => setShowPrice(e.target.checked)}
            />
            Stock price (right axis)
          </label>
        </div>
      </div>

      {typed.kind === 'invalid' && (
        <p id="stock-sip-custom-hint" className={styles.hint} role="status">
          {typed.reason} Showing {rupeesWhole(amount)} until corrected.
        </p>
      )}

      {failed && (
        <p className={styles.error} role="alert">
          Could not load 10-year split-adjusted price history for {symbol}.
        </p>
      )}
      {!failed && !points && <p className={styles.empty}>Loading split-adjusted price history…</p>}
      {points && !result && (
        <p className={styles.empty}>
          {symbol} has less than {years} {years === 1 ? 'year' : 'years'} of daily price history, so that window cannot be simulated.
        </p>
      )}

      {result && chart && shown && (
        <>
          <dl className={styles.kpis}>
            <div className={styles.kpiCard}>
              <dt>Total invested</dt>
              <dd>{rupeesWhole(investedShown ?? result.invested, masked)}</dd>
              <dd className={styles.kpiSub}>
                {result.instalments} {frequency} instalments
              </dd>
            </div>
            <div className={styles.kpiCard}>
              <dt>Current corpus</dt>
              <dd>{rupeesWhole(valueShown ?? result.value, masked)}</dd>
              <dd className={styles.kpiSub}>
                Uninvested cash: {rupeesWhole(result.uninvestedCash, masked)}
              </dd>
            </div>
            <div className={styles.kpiCard}>
              <dt>SIP XIRR</dt>
              <dd className={result.xirr === null ? '' : xirrPositive ? styles.up : styles.down}>
                {result.xirr === null ? '—' : formatPercent(xirrShown ?? result.xirr)}
              </dd>
              <dd className={styles.kpiSub}>
                {result.alphaPct !== null
                  ? `vs Nifty 50: ${result.alphaPct >= 0 ? '+' : '−'}${Math.abs(result.alphaPct).toFixed(1)}% pts`
                  : `Max DD: ${result.maxDrawdownPct.toFixed(1)}%`}
              </dd>
            </div>
            <div className={styles.kpiCard}>
              <dt>Shares accumulated</dt>
              <dd>{Math.round(sharesShown ?? result.shares).toLocaleString('en-IN')}</dd>
              <dd className={styles.kpiSub}>
                {result.avgBuyPrice !== null
                  ? `Avg buy ${formatInr(result.avgBuyPrice, 2, masked)} · Max DD ${result.maxDrawdownPct.toFixed(1)}%`
                  : `0 shares bought (cash held)`}
              </dd>
            </div>
          </dl>

          <svg
            ref={svgRef}
            className={styles.svg}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-label={`${symbol} ${frequency} SIP simulation of ${rupeesWhole(amount)} over ${years} years`}
            onPointerMove={onPointerMove}
            onPointerLeave={() => setHover(null)}
          >
            <line className={styles.grid} x1={PAD_LEFT} x2={WIDTH - padRight} y1={chart.baselineY} y2={chart.baselineY} />
            <text className={styles.axis} x={PAD_LEFT - 8} y={chart.baselineY + 3} textAnchor="end">
              {masked ? '•••' : '₹0'}
            </text>

            {chart.leftTicks.map((tick) => {
              const y = PAD_TOP + (1 - tick / chart.leftMax) * (HEIGHT - PAD_TOP - PAD_BOTTOM);
              return (
                <g key={tick}>
                  <line className={styles.grid} x1={PAD_LEFT} x2={WIDTH - padRight} y1={y} y2={y} />
                  <text className={styles.axis} x={PAD_LEFT - 8} y={y + 3} textAnchor="end">
                    {masked ? '•••' : compactInr(tick)}
                  </text>
                </g>
              );
            })}

            {showPrice &&
              chart.priceTicks.map((tick) => {
                const span = chart.priceDomain.max - chart.priceDomain.min;
                const y =
                  span === 0
                    ? PAD_TOP + (HEIGHT - PAD_TOP - PAD_BOTTOM) / 2
                    : PAD_TOP + (1 - (tick - chart.priceDomain.min) / span) * (HEIGHT - PAD_TOP - PAD_BOTTOM);
                return (
                  <text key={tick} className={styles.axisRight} x={WIDTH - padRight + 8} y={y + 3} textAnchor="start">
                    {masked ? '•••' : compactInr(tick)}
                  </text>
                );
              })}

            <text className={styles.axis} x={PAD_LEFT} y={HEIGHT - 6}>
              {formatDate(result.points[0]?.date ?? null)}
            </text>
            <text className={styles.axis} x={WIDTH - padRight} y={HEIGHT - 6} textAnchor="end">
              {formatDate(result.points[result.points.length - 1]?.date ?? null)}
            </text>

            <ChartReveal
              width={WIDTH}
              height={HEIGHT}
              replayKey={`${symbol}:${amount}:${years}:${frequency}:${stepUpPct}`}
            >
              <ChartArea d={chart.corpusAreaPath} tone="up" />
              <path className={styles.invested} d={chart.investedPath} />
              {chart.benchmarkPath && <path className={styles.benchmark} d={chart.benchmarkPath} />}
              {chart.pricePath && <path className={styles.priceLine} d={chart.pricePath} />}
              <path className={styles.corpus} d={chart.corpusPath} />
            </ChartReveal>

            {hover && (
              <>
                <line className={styles.guide} x1={hover.x} x2={hover.x} y1={PAD_TOP} y2={chart.baselineY} />
                <circle cx={hover.x} cy={hover.corpusY} r={4} fill="var(--app-gain)" />
              </>
            )}
          </svg>

          <p className={styles.readout}>
            {formatDate(shown.date)} · corpus {rupeesWhole(shown.corpusValue, masked)} · invested{' '}
            {rupeesWhole(shown.invested, masked)} · {shown.sharesHeld.toLocaleString('en-IN')} shares · cash{' '}
            {rupeesWhole(shown.cashWallet, masked)} · price {formatInr(shown.stockPrice, 2, masked)}
            {showBenchmark && shown.benchmarkCorpusValue !== null
              ? ` · Nifty SIP ${rupeesWhole(shown.benchmarkCorpusValue, masked)}`
              : ''}
          </p>

          <ul className={styles.legend} aria-hidden="true">
            <li>
              <span className={styles.keyCorpus} /> Corpus value (₹)
            </li>
            <li>
              <span className={styles.keyInvested} /> Cumulative invested (₹)
            </li>
            {chart.benchmarkPath && (
              <li>
                <span className={styles.keyBenchmark} /> Nifty 50 SIP (₹)
              </li>
            )}
            {chart.pricePath && (
              <li>
                <span className={styles.keyPrice} /> Split-adjusted price (right axis)
              </li>
            )}
          </ul>
        </>
      )}

      <p className={styles.note}>
        Historical lookback on split-adjusted closing prices (excluding dividends, brokerage, STT, and taxes). Purchases whole NSE shares only and carries uninvested cash forward. Past XIRR does not guarantee future returns and is not investment advice.
      </p>
    </section>
  );
}
