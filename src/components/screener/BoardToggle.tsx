import Link from 'next/link';
import { entryKey } from '@/lib/conviction/board';
import type { EntryKind } from '@/lib/conviction/schema';
import type { Board } from './useBoard';
import styles from './BoardToggle.module.css';

interface BoardToggleProps {
  /** NSE symbol, or a fund's scheme code. */
  readonly symbol: string;
  readonly board: Board;
  readonly kind?: EntryKind;
  /** What to call it for screen readers, when the symbol is a code. */
  readonly label?: string;
}

/** The small "+ Board" control in a result list. Something already on the board only links there. */
export function BoardToggle({ symbol, board, kind = 'stock', label = symbol }: BoardToggleProps) {
  if (!board.symbols) return null;
  if (board.symbols.has(entryKey({ kind, symbol }))) {
    return (
      <Link href="/markets" className={styles.on} aria-label={`${label} is on your board`}>
        ✓ On board
      </Link>
    );
  }
  return (
    <button type="button" className={styles.add} disabled={board.busy !== null} onClick={() => board.add(symbol, kind)} aria-label={`Add ${label} to your board`}>
      + Board
    </button>
  );
}
