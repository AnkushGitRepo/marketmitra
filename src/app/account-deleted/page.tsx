import type { Metadata } from 'next';
import Link from 'next/link';
import { isHosted } from '@/lib/deployment-mode';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'Deleted', robots: { index: false } };

// Public: by the time a visitor lands here the account, and with it the sign-in, is already gone (#783).
export default function AccountDeletedPage() {
  const hosted = isHosted();
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.title}>{hosted ? 'Your account has been deleted' : 'Your data has been erased'}</h1>
        <p className={styles.text}>
          {hosted
            ? 'Your data and your sign-in have been permanently erased. Thank you for using MarketMitra.'
            : 'Everything this install stored for you has been permanently erased.'}
        </p>
        <p className={styles.foot}>
          <Link href="/">Go to the home page</Link>
        </p>
      </div>
    </main>
  );
}
