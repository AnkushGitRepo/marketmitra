'use client';

import dynamic from 'next/dynamic';
import { useCallback, useState } from 'react';
import type { NavPoint } from '@/lib/funds/types';
import { NavChart } from './NavChart';
import styles from './FundChartPanel.module.css';

// Loaded only when the user switches to the SIP simulator tab (#692).
const SipSimulator = dynamic(() => import('./SipSimulator').then((m) => m.SipSimulator), { ssr: false });

type Mode = 'nav' | 'sip';

interface FundChartPanelProps {
  readonly schemeCode: number;
  readonly initialSeries: readonly NavPoint[];
}

const MODES: readonly { readonly id: Mode; readonly label: string }[] = [
  { id: 'nav', label: 'NAV history' },
  { id: 'sip', label: 'SIP simulator' },
];

export function FundChartPanel({ schemeCode, initialSeries }: FundChartPanelProps) {
  const [mode, setMode] = useState<Mode>('nav');
  // Kept here, with the scheme it belongs to, so leaving the simulator and coming back does not download it again.
  const [history, setHistory] = useState<{ readonly code: number; readonly series: readonly NavPoint[] } | null>(null);
  const keepHistory = useCallback((series: readonly NavPoint[]) => setHistory({ code: schemeCode, series }), [schemeCode]);
  // The toggle lives inside the card's own header, so the card starts at the same top edge as the X-Ray beside it (#300).
  const toggle = (
    <div className={styles.modes} role="group" aria-label="Chart mode">
      {MODES.map((m) => (
        <button key={m.id} type="button" className={`${styles.mode} ${m.id === mode ? styles.active : ''}`} aria-pressed={m.id === mode} onClick={() => setMode(m.id)}>
          {m.label}
        </button>
      ))}
    </div>
  );
  return (
    <div className={styles.panel}>
      {mode === 'nav' ? (
        <NavChart schemeCode={schemeCode} initialRange="1y" initialSeries={initialSeries} leading={toggle} />
      ) : (
        <SipSimulator
          key={schemeCode}
          schemeCode={schemeCode}
          series={history?.code === schemeCode ? history.series : null}
          onSeries={keepHistory}
          leading={toggle}
        />
      )}
    </div>
  );
}
