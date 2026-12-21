// The web tools for an analyst's check (#612). A check has no user typing an address, so a page may be opened only if a search in this run
// returned it, and the addresses that came back are kept: they are the only sources memory may cite (see `applyFindings`).

import type { WebToolDeps } from '@/lib/ai/research/webTools';
import { normalizeUrl } from '@/lib/mitra-chat/webTools';

export function collectingWebDeps(base: WebToolDeps): { deps: WebToolDeps; urls: () => string[] } {
  const seen = new Set<string>();
  const note = (hits: readonly { url: string }[]): void => {
    for (const h of hits) {
      const n = normalizeUrl(h.url);
      if (n) seen.add(n);
    }
  };
  const { searchDetailed } = base;
  const deps: WebToolDeps = {
    search: async (query) => {
      const hits = await base.search(query);
      note(hits);
      return hits;
    },
    searchDetailed: searchDetailed
      ? async (query) => {
          const found = await searchDetailed(query);
          note(found.hits);
          return found;
        }
      : undefined,
    fetchPage: async (url, maxChars) => {
      const n = normalizeUrl(url);
      if (!n || !seen.has(n)) return { ok: false, reason: 'that address did not come from a search result, so it was not opened' };
      return base.fetchPage(url, maxChars);
    },
  };
  return { deps, urls: () => [...seen] };
}
