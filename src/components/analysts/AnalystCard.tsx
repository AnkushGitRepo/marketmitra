import Link from 'next/link';
import { attentionReason, deskTone, menuActions, primaryAction, problemReason, queueLabel, queueState, type DeskTone, type RosterAnalyst } from '@/lib/analysts/desk';
import { agoLabel, withoutSymbol } from '@/lib/analysts/format';
import { CardMenu } from './CardMenu';
import styles from './AnalystDesk.module.css';

interface AnalystCardProps {
  readonly analyst: RosterAnalyst;
  readonly all: readonly RosterAnalyst[];
  readonly usage: { used: number; cap: number };
  readonly now: Date;
  readonly busy: string | null;
  readonly onRead: (symbol: string) => void;
  readonly onChat: (symbol: string) => void;
  readonly onAnalyze: (symbol: string) => void;
  readonly onSetStatus: (symbol: string, status: 'active' | 'paused') => void;
  readonly onRemove: (symbol: string) => void;
  /** When false, a card without a dossier offers Generate dossier instead of waiting on the schedule. */
  readonly auto: boolean;
}

const formatPrice = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const TONE_VIEW: Record<DeskTone, { label: string; style: 'bad' | 'good' | 'muted' | 'warn' | 'wait' }> = {
  attention: { label: 'Needs attention', style: 'bad' },
  problem: { label: 'Needs a fix', style: 'warn' },
  catalyst: { label: 'Catalyst', style: 'good' },
  quiet: { label: 'Quiet', style: 'muted' },
  waiting: { label: 'Building dossier', style: 'wait' },
  paused: { label: 'Paused', style: 'muted' },
};

export function AnalystCard({ analyst: a, all, usage, now, busy, auto, onRead, onChat, onAnalyze, onSetStatus, onRemove }: AnalystCardProps) {
  const tone = deskTone(a, now);
  const queue = queueLabel(queueState(a, all, usage, auto));
  const needsKey = queue === 'Waiting for an AI key';
  // A waiting analyst says where it is in the queue; everything else uses the one shared tone.
  const view = tone === 'waiting' && queue ? { label: queue, style: needsKey ? ('bad' as const) : queue.startsWith('Scheduled') || queue.startsWith('Daily') ? ('warn' as const) : ('wait' as const) } : TONE_VIEW[tone];
  // One line of what changed, never the dossier summary again: the headline that put it here, or an honest "nothing new".
  const headline = withoutSymbol(attentionReason(a, now) ?? problemReason(a) ?? a.recent[0]?.title ?? '', a.symbol) || (a.hasDossier ? 'No material change in the last 24 hours.' : (a.statusNote ?? 'No journal entries yet.'));
  const primary = primaryAction(a, auto);
  const primaryBusy = busy === `analyze-${a.symbol}` || (primary.kind === 'resume' && busy === `status-${a.symbol}`);
  const runPrimary = () => {
    if (primary.kind === 'dossier') onRead(a.symbol);
    else if (primary.kind === 'resume') onSetStatus(a.symbol, 'active');
    else onAnalyze(a.symbol);
  };
  const up = (a.quote?.changePct ?? 0) >= 0;
  return (
    <li className={styles.card} data-attention={tone === 'attention' ? 'true' : undefined}>
      <div className={styles.cardHead}>
        <span className={styles.symbol}>{a.symbol}</span>
        {a.weightPct !== null && <span className={styles.weight}>{a.weightPct}%</span>}
        {a.source === 'watcher' && <span className={styles.source}>Watcher</span>}
        <span className={`${styles.status} ${styles[`tone_${view.style}`]}`}>{view.label}</span>
        {a.breaches.length > 0 && (
          <span className={styles.thesisBadge} title={a.breaches.join('; ')}>
            Thesis breach
          </span>
        )}
        {a.quote && (
          <span className={styles.price}>
            {formatPrice(a.quote.price)}
            {a.quote.changePct !== null && (
              <span className={up ? styles.up : styles.down}>
                {' '}
                <span aria-hidden="true">{up ? '▲' : '▼'}</span> {up ? '+' : ''}
                {a.quote.changePct.toFixed(2)}%
                <span className={styles.srOnly}> today</span>
              </span>
            )}
          </span>
        )}
      </div>
      <p className={tone === 'attention' ? styles.reason : styles.latest}>{headline}</p>
      <p className={styles.checked}>Checked {agoLabel(a.lastCheckedAt, now)}</p>
      <div className={styles.actions}>
        {primary.kind === 'key' ? (
          <Link href="/settings" className={styles.primary}>
            {primary.label}
          </Link>
        ) : (
          <button type="button" className={primary.kind === 'dossier' ? styles.outline : styles.primary} disabled={primaryBusy} onClick={runPrimary}>
            {primaryBusy ? 'Working…' : primary.label}
          </button>
        )}
        <button type="button" className={styles.outline} onClick={() => onChat(a.symbol)}>
          Chat
        </button>
        <CardMenu
          label={`More actions for ${a.symbol}`}
          items={menuActions(a)}
          disabled={busy === `status-${a.symbol}` || busy === `rm-${a.symbol}`}
          onSelect={(id) => (id === 'remove' ? onRemove(a.symbol) : onSetStatus(a.symbol, id === 'resume' ? 'active' : 'paused'))}
        />
      </div>
    </li>
  );
}
