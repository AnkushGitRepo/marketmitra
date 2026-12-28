'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { Bar, RangeKey } from '@/lib/chart/bars';
import { StockChart } from './StockChart';
import styles from './StockChartPanel.module.css';

// Loaded only when the user switches to the SIP simulator tab (#710).
const StockSipSimulator = dynamic(() => import('./StockSipSimulator').then((m) => m.StockSipSimulator), { ssr: false });

type ChartMode = 'price' | 'sip';

interface StockChartPanelProps {
  readonly symbol: string;
  readonly bars: Bar[];
  readonly alertHref: string;
  readonly onAlert?: () => void;
  readonly onRangeChange: (range: RangeKey) => void;
}

const MODES: readonly { readonly id: ChartMode; readonly label: string }[] = [
  { id: 'price', label: 'Price chart' },
  { id: 'sip', label: 'SIP simulator' },
];

/** Single chart container on /stock/[ticker] toggling between the interactive price workspace and the whole-share SIP simulator. */
export function StockChartPanel({ symbol, bars, alertHref, onAlert, onRangeChange }: StockChartPanelProps) {
  const [mode, setMode] = useState<ChartMode>('price');

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.modes} role="group" aria-label="Chart mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`${styles.mode} ${m.id === mode ? styles.active : ''}`}
              aria-pressed={m.id === mode}
              onClick={() => setMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
        {mode === 'sip' && <span className={styles.subnote}>Whole NSE shares · cash rollover</span>}
      </div>

      {mode === 'price' ? (
        <StockChart
          symbol={symbol}
          bars={bars}
          alertHref={alertHref}
          onAlert={onAlert}
          onRangeChange={onRangeChange}
        />
      ) : (
        <StockSipSimulator key={symbol} symbol={symbol} />
      )}
    </div>
  );
}
