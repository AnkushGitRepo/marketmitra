'use client';

import { useMemo } from 'react';
import { formatInr } from '@/lib/dashboard/format';
import { useMask } from '@/lib/dashboard/MaskContext';
import { portfolioTotals } from '@/lib/portfolio/portfolioMetrics';
import { buildStarterPrompts, FALLBACK_STARTERS, greetingFor, portfolioStatus, type StarterId, type StarterPrompt } from '@/lib/mitra-chat/starters';
import type { ChatContextState } from './useChatContext';
import styles from './EmptyState.module.css';

function StarterIcon({ id }: { readonly id: StarterId }) {
  const common = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (id) {
    case 'concentration':
      return <svg {...common}><path d="M12 3v9l6.5 6.5" /><circle cx="12" cy="12" r="9" /></svg>;
    case 'sector':
    case 'compare':
      return <svg {...common}><path d="M12 3v18M4 7h16M6 7l-2 6h4l-2-6Zm12 0-2 6h4l-2-6Z" /></svg>;
    case 'winner':
      return <svg {...common}><path d="m3 17 6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>;
    case 'drawdown':
      return <svg {...common}><path d="m3 7 6 6 4-4 8 8" /><path d="M14 17h7v-7" /></svg>;
    case 'ipo':
      return <svg {...common}><path d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.5-.8Z" /></svg>;
    case 'start':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><polygon points="10 14 14 10 12 16 10 14" /></svg>;
    case 'document':
      return <svg {...common}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6M8 13h8M8 17h5" /></svg>;
  }
}

interface EmptyStateProps {
  readonly state: ChatContextState;
  readonly onPrompt: (card: StarterPrompt) => void;
}

const NO_HOLDINGS_LINE = 'Ask about a company, the market, or attach an annual report, broker screenshot or earnings-call recording.';
const WITH_HOLDINGS_LINE = 'Ask about your holdings, sector risk, or paste an annual report.';

/** The new-chat screen: a greeting, a live portfolio status, and starter prompts built from the user's own holdings. */
export function EmptyState({ state, onPrompt }: EmptyStateProps) {
  const { masked } = useMask();
  const ready = state.status === 'ready' ? state.context : null;

  const cards = useMemo(() => (ready ? buildStarterPrompts(ready.holdings) : [...FALLBACK_STARTERS]), [ready]);
  const status = useMemo(() => {
    if (!ready) return null;
    return portfolioStatus(portfolioTotals(ready.holdings), (n) => formatInr(n, 0, masked));
  }, [ready, masked]);
  // Computed on the client after the context arrives, so the time of day is never a server/client mismatch.
  const greeting = useMemo(() => (ready ? greetingFor(new Date(), ready.firstName) : null), [ready]);
  const loading = state.status === 'loading';

  return (
    <div className={styles.root}>
      <p className={styles.greeting}>{greeting ?? (loading ? ' ' : 'Hello')}</p>
      <h2 className={styles.title}>Mitra financial copilot</h2>
      {loading ? (
        <p className={`${styles.status} ${styles.skeleton}`} aria-hidden="true" />
      ) : (
        <p className={styles.status}>{status ? `${status} ${WITH_HOLDINGS_LINE}` : NO_HOLDINGS_LINE}</p>
      )}

      <div className={styles.cards} aria-busy={loading}>
        {loading
          ? [0, 1, 2, 3].map((i) => <span key={i} className={`${styles.card} ${styles.cardSkeleton}`} aria-hidden="true" />)
          : cards.map((card) => (
              <button key={card.id} type="button" className={styles.card} onClick={() => onPrompt(card)}>
                <span className={styles.cardHead}>
                  <span className={styles.cardIcon} aria-hidden="true"><StarterIcon id={card.id} /></span>
                  <span>{card.title}</span>
                </span>
                <span className={styles.cardText}>{card.action === 'attach' ? 'Attach a PDF or recording and Mitra will read it with you.' : card.prompt}</span>
              </button>
            ))}
      </div>
    </div>
  );
}
