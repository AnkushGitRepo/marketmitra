// Which addresses `fetch_page` may open (#744). A model can be told by a page or a note to open `https://example.com/?d=<holdings>`,
// so an address it writes itself is never fetched: only one a search of this run returned, or one seeded by the caller (typed by the user).

import type { WebToolDeps } from './webTools';

const TRAILING = /[.,;:!?]+$/;

/** An address in a comparable form: no fragment, no trailing slash or sentence punctuation, lower-case host. Null when it is not a plain web address. */
export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim().replace(TRAILING, ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    u.hash = '';
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

export interface GuardedWeb {
  readonly deps: WebToolDeps;
  /** Adds an address that may be opened. */
  readonly allow: (url: string) => void;
}

const REFUSED = 'that address did not come from a search result or from the user, so it was not opened';

/** `deps` with `fetchPage` limited to allowed addresses. One instance per run or reply. */
export function guardFetch(base: WebToolDeps, seeds: Iterable<string> = []): GuardedWeb {
  // Comparable form -> the address as it was given. The latter is fetched, so the model cannot smuggle text in a variant of it.
  const allowed = new Map<string, string>();
  const allow = (url: string): void => {
    const n = normalizeUrl(url);
    if (n && !allowed.has(n)) allowed.set(n, url);
  };
  for (const s of seeds) allow(s);
  const allowHits = (hits: readonly { url: string }[]): void => hits.forEach((h) => allow(h.url));
  const { searchDetailed } = base;
  const deps: WebToolDeps = {
    search: async (query, signal) => {
      const hits = await base.search(query, signal);
      allowHits(hits);
      return hits;
    },
    // Whatever a provider finds may be opened later in this run, exactly like a keyless result.
    searchDetailed: searchDetailed
      ? async (query, signal) => {
          const found = await searchDetailed(query, signal);
          allowHits(found.hits);
          return found;
        }
      : undefined,
    fetchPage: async (url, maxChars, signal) => {
      const n = normalizeUrl(url);
      const original = n ? allowed.get(n) : undefined;
      return original === undefined ? { ok: false, reason: REFUSED } : base.fetchPage(original, maxChars, signal);
    },
  };
  return { deps, allow };
}
