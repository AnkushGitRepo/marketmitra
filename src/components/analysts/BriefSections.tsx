import { istDate, kindLabel, sourceHost, withoutSymbol } from '@/lib/analysts/format';
import { positionLine } from '@/lib/analysts/briefEmail';
import type { Dispatch, DispatchItem } from '@/lib/analysts/dispatch';
import { safeHref } from '@/lib/security/safeHref';
import styles from './MorningBrief.module.css';

export interface BriefActions {
  readonly onAsk: (symbol: string, title: string) => void;
  readonly onDossier: (symbol: string) => void;
}

interface ItemListProps extends BriefActions {
  readonly heading: string;
  readonly tone: 'attention' | 'catalyst';
  readonly items: readonly DispatchItem[];
  /** Attention rows also offer the dossier; catalysts keep to one action. */
  readonly withDossier: boolean;
}

function ItemList({ heading, tone, items, withDossier, onAsk, onDossier }: ItemListProps) {
  if (items.length === 0) return null;
  return (
    <section aria-label={heading}>
      <h3 className={styles.h}>{heading}</h3>
      <ul className={styles.list}>
        {items.map((i, n) => (
          <li key={`${i.symbol}-${n}`} className={styles.item} data-tone={tone}>
            <div className={styles.itemHead}>
              <strong>{i.symbol}</strong>
              <span className={styles.kind}>{kindLabel(i.kind)}</span>
              {i.weightPct !== null && <span className={styles.weight}>{i.weightPct}%</span>}
            </div>
            <p className={styles.itemTitle}>{withoutSymbol(i.title, i.symbol)}</p>
            {i.body && <p className={styles.itemBody}>{i.body}</p>}
            {i.change && (
              <p className={styles.itemBody}>
                <strong>Was:</strong> {i.change.was}
                <br />
                <strong>Now:</strong> {i.change.now}
              </p>
            )}
            <dl className={styles.facts}>
              {i.ts && (
                <div>
                  <dt>When</dt>
                  <dd>{istDate(i.ts)}</dd>
                </div>
              )}
              {i.weightPct !== null && (
                <div>
                  <dt>Your position</dt>
                  <dd>{i.weightPct}% of your portfolio</dd>
                </div>
              )}
              {i.position && (
                <div>
                  <dt>Your cost</dt>
                  <dd>{positionLine(i.position)}</dd>
                </div>
              )}
              {i.question && (
                <div>
                  <dt>To check next</dt>
                  <dd>{i.question}</dd>
                </div>
              )}
            </dl>
            <div className={styles.itemActions}>
              {i.sourceUrl && (
                <a className={styles.link} href={safeHref(i.sourceUrl)} target="_blank" rel="noopener noreferrer">
                  Source: {sourceHost(i.sourceUrl)}
                </a>
              )}
              <button type="button" className={styles.link} onClick={() => onAsk(i.symbol, i.title)}>
                Ask {i.symbol} analyst
              </button>
              {withDossier && (
                <button type="button" className={styles.link} onClick={() => onDossier(i.symbol)}>
                  View dossier
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One scannable row per item for the page: the full reading lives in the full memo. */
function CompactList({ heading, tone, items, onAsk }: { readonly heading: string; readonly tone: 'attention' | 'catalyst'; readonly items: readonly DispatchItem[]; readonly onAsk: BriefActions['onAsk'] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={heading}>
      <h3 className={styles.h}>{heading}</h3>
      <ul className={styles.list}>
        {items.map((i, n) => (
          <li key={`${i.symbol}-${n}`} className={styles.row} data-tone={tone}>
            <strong className={styles.rowSymbol}>{i.symbol}</strong>
            <span className={styles.rowTitle}>{withoutSymbol(i.title, i.symbol)}</span>
            <span className={styles.rowMeta}>{[i.weightPct === null ? null : `${i.weightPct}%`, i.position ? `${i.position.pnlPct >= 0 ? '+' : ''}${i.position.pnlPct}% on cost` : null].filter(Boolean).join(' · ')}</span>
            {i.sourceUrl && (
              <a className={styles.link} href={safeHref(i.sourceUrl)} target="_blank" rel="noopener noreferrer">
                Source
              </a>
            )}
            <button type="button" className={styles.link} onClick={() => onAsk(i.symbol, i.title)}>
              Ask analyst
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Pulse({ d, showCounts, compact }: { readonly d: Dispatch; readonly showCounts: boolean; readonly compact: boolean }) {
  const needs = new Set(d.attention.map((i) => i.symbol)).size;
  const good = new Set(
    d.catalysts.map((i) => i.symbol).filter((s) => !d.attention.some((a) => a.symbol === s)),
  ).size;
  return (
    <section className={styles.pulse} aria-label="Summary">
      <p className={compact ? styles.pulseClamp : styles.pulseText}>{d.pulse}</p>
      {showCounts && (
        <div className={styles.pills}>
          <span className={styles.pill} data-tone="attention">
            {needs} attention
          </span>
          <span className={styles.pill} data-tone="catalyst">
            {good} {good === 1 ? 'catalyst' : 'catalysts'}
          </span>
          <span className={styles.pill} data-tone="quiet">
            {d.quiet.length} quiet
          </span>
        </div>
      )}
    </section>
  );
}

function Quiet({ d }: { readonly d: Dispatch }) {
  if (d.quiet.length === 0) return null;
  return (
    <section aria-label="Quiet holdings">
      <h3 className={styles.h}>Quiet holdings · nothing material in 24 hours</h3>
      <ul className={styles.chips}>
        {d.quiet.map((q) => (
          <li key={q.symbol} className={styles.chip}>
            {q.symbol}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One brief, top to bottom. `compact` is the scannable page view (a short summary and one row per item); the default is the full memo
 * with every item expanded, shown in the drawer.
 */
export function BriefSections({
  d,
  onAsk,
  onDossier,
  showCounts = true,
  compact = false,
}: { readonly d: Dispatch; readonly showCounts?: boolean; readonly compact?: boolean } & BriefActions) {
  return (
    <div className={styles.view}>
      <Pulse d={d} showCounts={showCounts} compact={compact} />
      {compact ? (
        <>
          <CompactList heading="Requires attention" tone="attention" items={d.attention} onAsk={onAsk} />
          <CompactList heading="Catalysts and tailwinds" tone="catalyst" items={d.catalysts} onAsk={onAsk} />
        </>
      ) : (
        <>
          <ItemList heading="Requires attention" tone="attention" items={d.attention} withDossier onAsk={onAsk} onDossier={onDossier} />
          <ItemList heading="Catalysts and tailwinds" tone="catalyst" items={d.catalysts} withDossier={false} onAsk={onAsk} onDossier={onDossier} />
          <Quiet d={d} />
        </>
      )}
    </div>
  );
}
