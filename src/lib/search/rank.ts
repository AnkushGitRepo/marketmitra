// Ranked symbol and company search in the browser (#597): a port of services/fundamentals-api/app/services/search_index.py, so a
// keystroke needs no request. Keep the tiers and tie-breaks the same in both.

import type { SearchResultOut } from '@/lib/dashboard/fundamentalsApi';

export interface UniverseEntry {
  readonly symbol: string;
  readonly name: string;
  readonly isin?: string | null;
  readonly series?: string | null;
  readonly is_sme?: boolean;
  readonly sector?: string | null;
  readonly market_cap?: number | null;
}

export interface Universe {
  readonly companies: readonly UniverseEntry[];
  readonly indices: ReadonlyArray<{ readonly name: string; readonly symbol: string }>;
}

const ISIN = /^IN[EF][0-9A-Z]{9}$/;
const STOPWORDS = new Set(['limited', 'ltd', 'the', 'and', 'of']);
const FUZZY_MIN_LENGTH = 4;
const FUZZY_MIN_RATIO = 0.78;
const LIMIT = 15;

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Characters in the longest common block, plus the same on each side of it (Ratcliff/Obershelp, as Python's difflib). */
function matched(a: string, b: string): number {
  let best = 0;
  let endA = 0;
  let endB = 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] !== b[j - 1]) continue;
      current[j] = previous[j - 1] + 1;
      if (current[j] > best) [best, endA, endB] = [current[j], i, j];
    }
    previous = current;
  }
  if (best === 0) return 0;
  return best + matched(a.slice(0, endA - best), b.slice(0, endB - best)) + matched(a.slice(endA), b.slice(endB));
}

export function similarity(a: string, b: string): number {
  return a.length + b.length === 0 ? 1 : (2 * matched(a, b)) / (a.length + b.length);
}

/** 0 = no match. Tiers are spaced so the tie-breaks never reorder across match quality. */
function score(entry: UniverseEntry, query: string, tokens: readonly string[]): number {
  const symbol = entry.symbol.toLowerCase();
  const name = entry.name.toLowerCase();
  const nameWords = words(entry.name).filter((w) => !STOPWORDS.has(w));
  const compact = tokens.join('');

  if (entry.isin && entry.isin.toUpperCase() === query.toUpperCase()) return 1000;
  if (symbol === compact) return 100;
  if (symbol.startsWith(compact)) return 90;
  if (name.startsWith(query.toLowerCase())) return 80;
  if (tokens.every((t) => nameWords.some((w) => w.startsWith(t)))) return 70;
  if (symbol.includes(compact)) return 50;
  if (tokens.every((t) => name.includes(t))) return 40;
  if (compact.length >= FUZZY_MIN_LENGTH) {
    // Too different in length to reach the ratio, so skip the costly comparison.
    const close = [symbol, ...nameWords].filter((c) => (2 * Math.min(c.length, compact.length)) / (c.length + compact.length) >= FUZZY_MIN_RATIO);
    const ratio = Math.max(0, ...close.map((c) => similarity(compact, c)));
    if (ratio >= FUZZY_MIN_RATIO) return 30 * ratio;
  }
  return 0;
}

export function rankCompanies(entries: readonly UniverseEntry[], rawQuery: string, limit: number = LIMIT): UniverseEntry[] {
  const query = rawQuery.trim();
  if (words(query).length === 0) return [];
  const tokens = ISIN.test(query.toUpperCase()) ? [query.toLowerCase()] : words(query);
  return entries
    .map((entry) => ({ entry, points: score(entry, query, tokens) }))
    .filter((s) => s.points > 0)
    .sort(
      (a, b) =>
        b.points - a.points ||
        Number(a.entry.is_sme ?? false) - Number(b.entry.is_sme ?? false) ||
        (b.entry.market_cap ?? 0) - (a.entry.market_cap ?? 0) ||
        a.entry.symbol.length - b.entry.symbol.length ||
        (a.entry.symbol < b.entry.symbol ? -1 : 1)
    )
    .slice(0, limit)
    .map((s) => s.entry);
}

export function searchUniverse(universe: Universe, rawQuery: string): SearchResultOut[] {
  const query = rawQuery.trim();
  if (!query) return [];
  const indices = universe.indices
    .filter((i) => i.name.toUpperCase().includes(query.toUpperCase()))
    .map((i): SearchResultOut => ({ type: 'index', symbol: i.symbol, name: i.name, sector: null, series: null, is_sme: false }));
  const companies = rankCompanies(universe.companies, query).map(
    (c): SearchResultOut => ({ type: 'company', symbol: c.symbol, name: c.name, sector: c.sector ?? null, series: c.series ?? null, is_sme: c.is_sme ?? false })
  );
  return [...indices, ...companies].slice(0, LIMIT);
}
