'use client';

import { useEffect, useState } from 'react';
import { addToBoard, loadBoardSymbols } from '@/lib/conviction/addToBoard';

export interface Board {
  /** Null until the board is read, or if it cannot be: no buttons are shown then. */
  readonly symbols: ReadonlySet<string> | null;
  readonly busy: string | null;
  readonly error: string | null;
  readonly add: (symbol: string) => void;
}

/** One read of the conviction board for a whole result list, rather than one per row. */
export function useBoard(): Board {
  const [symbols, setSymbols] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void loadBoardSymbols().then((loaded) => {
      if (current) setSymbols(loaded);
    });
    return () => {
      current = false;
    };
  }, []);

  const add = (symbol: string) => {
    setBusy(symbol);
    setError(null);
    void addToBoard(symbol).then((problem) => {
      setBusy(null);
      if (problem) setError(problem);
      else setSymbols((prev) => new Set([...(prev ?? []), symbol]));
    });
  };

  return { symbols, busy, error, add };
}
