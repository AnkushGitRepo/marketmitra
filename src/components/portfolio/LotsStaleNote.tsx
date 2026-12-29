import Link from 'next/link';
import { lotsStaleMessage } from '@/lib/tax/lots';
import styles from './LotsStaleNote.module.css';

/** A warning, not an error: the change is saved and the lots are untouched (design kit: warning tone, always with words). */
export function LotsStaleNote({ symbols }: { readonly symbols: readonly string[] }) {
  return (
    <p className={styles.note}>
      {lotsStaleMessage(symbols)}{' '}
      <Link href="/portfolio/tax" className={styles.link}>
        Update lots on the Tax page
      </Link>
    </p>
  );
}
