import Link from 'next/link';
import { lotsStaleMessage } from '@/lib/tax/lots';
import styles from './LotsStaleNote.module.css';

/** A warning, not an error: the change is saved and the lots are untouched (design kit: warning tone, always with words). */
interface LotsStaleNoteProps {
  readonly symbols: readonly string[];
  /** False in the first-run wizard, where a link would pull the user out of setup. */
  readonly linked?: boolean;
}

export function LotsStaleNote({ symbols, linked = true }: LotsStaleNoteProps) {
  return (
    <p className={styles.note}>
      {lotsStaleMessage(symbols)}{' '}
      {linked ? (
        <Link href="/portfolio/tax" className={styles.link}>
          Update lots on the Tax page
        </Link>
      ) : (
        'You can update them on the Tax page after setup.'
      )}
    </p>
  );
}
