import Link from 'next/link';
import type { Board } from './useBoard';
import styles from './BoardToggle.module.css';

/** The small per-company "+ Board" control in screener results. A company already on the board only links there. */
export function BoardToggle({ symbol, board }: { readonly symbol: string; readonly board: Board }) {
  if (!board.symbols) return null;
  if (board.symbols.has(symbol)) {
    return (
      <Link href="/markets" className={styles.on} aria-label={`${symbol} is on your board`}>
        ✓ On board
      </Link>
    );
  }
  return (
    <button type="button" className={styles.add} disabled={board.busy !== null} onClick={() => board.add(symbol)} aria-label={`Add ${symbol} to your board`}>
      + Board
    </button>
  );
}
