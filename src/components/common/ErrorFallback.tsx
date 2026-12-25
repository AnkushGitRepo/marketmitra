'use client';

import styles from './DataUnavailable.module.css';

interface ErrorFallbackProps {
  /** Next.js's hash of the server error, so a report can be matched to the logs. */
  readonly digest?: string;
  readonly onRetry: () => void;
}

/** What a route error boundary shows: what happened, and a way to try again. Never the error message itself. */
export function ErrorFallback({ digest, onRetry }: ErrorFallbackProps) {
  return (
    <div className={styles.box} role="alert">
      <p className={styles.text}>Something went wrong while loading this page.</p>
      <div className={styles.row}>
        <button type="button" className={styles.btn} onClick={onRetry}>
          Try again
        </button>
        {digest && <span className={styles.hint}>Reference: {digest}</span>}
      </div>
    </div>
  );
}
