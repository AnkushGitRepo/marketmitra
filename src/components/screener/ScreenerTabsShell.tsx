'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import type { ScreenerFacets } from '@/lib/dashboard/screenerSchema';
import type { StockSipPage } from '@/lib/screener/sipSchema';
import { ScreenerModeTabs, type ScreenerMode } from './ScreenerModeTabs';

// The SIP tab's code loads only when it is shown.
const ScreenerSipView = dynamic(() => import('./ScreenerSipView').then((m) => m.ScreenerSipView), {
  loading: () => <p role="status">Loading SIP returns…</p>,
});

interface ScreenerTabsShellProps {
  readonly initialMode: ScreenerMode;
  /** Null unless the page opened on the SIP tab. */
  readonly initialSipPage: StockSipPage | null;
  readonly facets: ScreenerFacets;
  readonly boardCounts?: { readonly mainboard: number; readonly sme: number };
  readonly fundamentalsView: ReactNode;
}

/** Switches `/screener` cleanly between Fundamentals and Precomputed Stock SIP Returns (`?tab=sip`). */
export function ScreenerTabsShell({
  initialMode,
  initialSipPage,
  facets,
  boardCounts,
  fundamentalsView,
}: ScreenerTabsShellProps) {
  const [mode, setMode] = useState<ScreenerMode>(initialMode);

  const handleModeChange = (next: ScreenerMode) => {
    setMode(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'sip') {
        url.searchParams.set('tab', 'sip');
      } else {
        url.searchParams.delete('tab');
      }
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  };

  return (
    <>
      <ScreenerModeTabs mode={mode} onChange={handleModeChange} />
      {mode === 'sip' ? (
        <ScreenerSipView initialPage={initialSipPage} facets={facets} boardCounts={boardCounts} />
      ) : (
        fundamentalsView
      )}
    </>
  );
}
