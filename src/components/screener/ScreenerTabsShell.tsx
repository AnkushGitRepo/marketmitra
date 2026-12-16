'use client';

import { useState, type ReactNode } from 'react';
import type { ScreenerFacets } from '@/lib/dashboard/screenerSchema';
import type { StockSipPage } from '@/lib/screener/sipSchema';
import { ScreenerModeTabs, type ScreenerMode } from './ScreenerModeTabs';
import { ScreenerSipView } from './ScreenerSipView';

interface ScreenerTabsShellProps {
  readonly initialMode: ScreenerMode;
  readonly initialSipPage: StockSipPage;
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
