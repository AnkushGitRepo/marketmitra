'use client';

import { useEffect, useState } from 'react';
import type { ScreenerBoard, ScreenerFacets } from '@/lib/dashboard/screenerSchema';
import { facetsFor, facetsQuery, type FacetsReply } from '@/lib/screener/facets';

/** The dropdown lists for the chosen board and sector. A newer choice aborts the request before it. */
export function useScreenerFacets(base: ScreenerFacets, choice: { sector: string; industry: string; board: ScreenerBoard }): ScreenerFacets {
  const [reply, setReply] = useState<FacetsReply | null>(null);
  const query = facetsQuery(choice.sector, choice.board);

  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    fetch(`/api/screener/facets?${query}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`facets answered ${res.status}`);
        return res.json() as Promise<ScreenerFacets>;
      })
      .then((facets) => setReply({ query, facets }))
      .catch(() => {
        if (!controller.signal.aborted) setReply({ query, facets: null });
      });
    return () => controller.abort();
  }, [query]);

  return facetsFor(base, reply, query, choice);
}
