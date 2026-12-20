// Shared by the provider adapters: turning a provider's result row into a SearchHit, and a page into the shape the reader expects.

import { hostOf, type SearchHit } from '../searchHits';

const SNIPPET_CHARS = 300;

export interface RawHit {
  readonly url: string;
  readonly title?: string | null;
  readonly snippet?: string | null;
  readonly date?: string | null;
}

/** Keeps only public web addresses; a row without one is dropped. */
export function toHits(rows: readonly RawHit[], limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    let parsed: URL;
    try {
      parsed = new URL(row.url);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
    if (seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    const day = row.date && /^\d{4}-\d{2}-\d{2}/.test(row.date) ? row.date.slice(0, 10) : null;
    hits.push({
      title: (row.title ?? '').trim() || hostOf(parsed.href),
      url: parsed.href,
      snippet: (row.snippet ?? '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_CHARS),
      source: hostOf(parsed.href),
      date: day,
      readable: true,
    });
    if (hits.length >= limit) break;
  }
  return hits;
}
