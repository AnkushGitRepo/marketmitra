'use client';

import { ErrorFallback } from '@/components/common/ErrorFallback';
import './globals.css';
import styles from './global-error.module.css';

/** The last resort: replaces the root layout, so it brings its own document, styles and title. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong — MarketMitra</title>
        <main className={styles.main}>
          <ErrorFallback digest={error.digest} onRetry={retry} />
        </main>
      </body>
    </html>
  );
}
