'use client';

import { searchSymbolsClient } from '@/lib/search/client';
import { useEffect, useState } from 'react';
import type { SearchResultOut } from '@/lib/dashboard/fundamentalsApi';

const DEBOUNCE_MS = 150;

/** Debounced NSE symbol search for the quick-add row. Unlike the header search it never navigates; companies only. */
export function useTickerSearch(query: string) {
  const trimmed = query.trim();
  const [results, setResults] = useState<SearchResultOut[]>([]);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (trimmed.length === 0) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      searchSymbolsClient(trimmed, controller.signal)
        .then((data: SearchResultOut[]) => {
          setResults(data.filter((r) => r.type === 'company'));
          setUnavailable(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setResults([]);
          setUnavailable(true);
        })
        .finally(() => setLoading(false));
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  const idle = trimmed.length === 0;
  return { results: idle ? [] : results, loading: idle ? false : loading, unavailable: idle ? false : unavailable };
}
