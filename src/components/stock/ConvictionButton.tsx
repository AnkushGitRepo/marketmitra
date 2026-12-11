'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { addToBoard, loadBoardStatus, type BoardStatus } from '@/lib/conviction/addToBoard';
import styles from './ConvictionButton.module.css';

/** "+ Add to board": puts this stock on the conviction board (Markets), where the target price and note are set.
 * Renders nothing until the board has been read, or if it cannot be. */
export function ConvictionButton({ symbol }: { readonly symbol: string }) {
  const [loaded, setLoaded] = useState<{ readonly symbol: string; readonly status: BoardStatus } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void loadBoardStatus(symbol).then((status) => {
      if (current) setLoaded({ symbol, status });
    });
    return () => {
      current = false;
    };
  }, [symbol]);

  const status = loaded?.symbol === symbol ? loaded.status : null;
  if (status === null || status === 'unavailable') return null;

  if (status === 'on_board') {
    return (
      <Link href="/markets" className={styles.btn}>
        ✓ On your board
      </Link>
    );
  }

  const add = async () => {
    setBusy(true);
    setError(null);
    const problem = await addToBoard(symbol);
    setBusy(false);
    if (problem) setError(problem);
    else setLoaded({ symbol, status: 'on_board' });
  };

  return (
    <>
      <button type="button" className={styles.btn} disabled={busy} onClick={() => void add()}>
        + Add to board
      </button>
      {error ? (
        <span className={styles.error} role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}
