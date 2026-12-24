import Link from 'next/link';
import { buildSparkline } from '@/lib/dashboard/chartMath';
import type { IndexQuoteOut } from '@/lib/dashboard/fundamentalsApi';
import { indexFigures } from '@/lib/dashboard/indexFigures';
import styles from './IndexCard.module.css';

const TONE_COLOR = { up: 'var(--app-gain)', down: 'var(--app-loss)', flat: 'var(--app-text-muted)' } as const;
const SPARK_COLOR = { up: 'var(--app-teal)', down: 'var(--app-loss-soft)', flat: 'var(--app-text-faint)' } as const;
const GLYPH = { up: '▲', down: '▼', flat: '' } as const;
const SPOKEN = { up: 'up', down: 'down', flat: '' } as const;

export function IndexCard({ index }: { index: IndexQuoteOut }) {
  const f = indexFigures(index);
  const spark = buildSparkline(index.spark);

  return (
    <Link href={`/index/${encodeURIComponent(index.name)}`} className={styles.card}>
      <p className={styles.name}>{index.name}</p>
      <p className={styles.value}>{f.value ?? '—'}</p>
      <div className={styles.footer}>
        <span className={styles.chg} style={{ color: TONE_COLOR[f.tone] }}>
          {f.change === null || f.changePct === null ? (
            'Change not available'
          ) : (
            <>
              <span aria-hidden="true">{GLYPH[f.tone]}</span>
              {SPOKEN[f.tone] && <span className={styles.srOnly}>{SPOKEN[f.tone]} </span>} {f.change} ({f.changePct})
            </>
          )}
        </span>
        {spark && (
          <svg viewBox="0 0 120 34" preserveAspectRatio="none" className={styles.spark} aria-hidden="true">
            <path
              d={spark}
              fill="none"
              stroke={SPARK_COLOR[f.tone]}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={styles.sparkPath}
            />
          </svg>
        )}
      </div>
    </Link>
  );
}
