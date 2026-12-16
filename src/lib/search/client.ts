// Search as the user types (#597): the company list is downloaded once per page load and ranked here. If it cannot be
// loaded, each query goes to the server as before.

import type { SearchResultOut } from '@/lib/dashboard/fundamentalsApi';
import { searchUniverse, type Universe } from './rank';

type Fetcher = typeof fetch;

let loading: Promise<Universe | null> | null = null;

export function resetUniverse(): void {
  loading = null;
}

/** Starts the download ahead of the first keystroke; safe to call repeatedly. */
export function preloadUniverse(fetcher: Fetcher = fetch): Promise<Universe | null> {
  loading ??= fetcher('/api/search/universe')
    .then(async (res) => {
      const body = res.ok ? ((await res.json()) as Universe) : null;
      return body && Array.isArray(body.companies) && body.companies.length > 0 ? body : null;
    })
    .catch(() => null)
    .then((universe) => {
      if (!universe) loading = null;
      return universe;
    });
  return loading;
}

export async function searchSymbolsClient(query: string, signal?: AbortSignal, fetcher: Fetcher = fetch): Promise<SearchResultOut[]> {
  const universe = await preloadUniverse(fetcher);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (universe) return searchUniverse(universe, query);
  const res = await fetcher(`/api/search?q=${encodeURIComponent(query)}`, { signal });
  return res.ok ? ((await res.json()) as SearchResultOut[]) : [];
}
