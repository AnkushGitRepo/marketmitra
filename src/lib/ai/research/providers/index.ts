// The web access Mitra and the research agent really use (#607): `search` and `fetchPage` that walk a chain of free hosted providers and end at
// the keyless path (Google News RSS, our own plain fetch).
//
//   search: providers in order (each rested while out of credits or limited) -> keyless. A "results are headlines only" notice goes to the model
//           whenever providers were set up but none answered, so a degraded answer is never silent.
//   fetch : our plain fetch first (free, honest). Providers are tried only when it was refused (401/403/406/429/451/5xx), found no text (a page
//           that needs JavaScript, a scanned PDF) or found almost none (a block page). Not for a 404. Not for BSE/NSE (hosts.ts).
//
// With no keys set none of this is active. The allow-list on which addresses may be opened, the per-reply budget and the fencing of the text all
// stay in front of this, in mitra-chat/webTools.ts and research/webTools.ts.

import { type FetchResult, type FetchedDocument } from '../fetchDocument';
import type { SearchHit } from '../searchHits';
import type { WebToolDeps } from '../webTools';
import { chainOptions } from './chainOptions';
import { runChain, type Candidate, type ChainResult } from './chain';
import { activeProviders, DEFAULT_PAGE_ORDER, DEFAULT_SEARCH_ORDER, parseOrder, providerKey, type Env } from './config';
import { createFirecrawlPage, createFirecrawlSearch } from './firecrawl';
import { createLangSearch } from './langsearch';
import { createTavilyPage, createTavilySearch } from './tavily';
import { createTinyFishPage, createTinyFishSearch } from './tinyfish';
import { reportProviderEvent } from './events';
import { isNoProviderHost, NO_PROVIDER_REASON } from './hosts';
import type { Fetch } from './http';
import type { HealthStore } from './health';
import type { PageProvider, ReadPage, SearchProvider } from './types';

/** A page shorter than this from our own fetch is probably a block or "enable JavaScript" page, so a provider gets a try. */
export const MIN_USEFUL_PAGE_CHARS = 300;
/** A page from a provider shorter than this is not a read (Tavily gave 402 characters for a news front page). */
export const MIN_PROVIDER_PAGE_CHARS = 500;

export const DEGRADED_NOTICE =
  'The web search services were unavailable just now, so these results are news headlines only and may miss company, broker and filing pages. If the answer depends on those, say so plainly and ask the user for a link.';
export const USER_CAP_NOTICE =
  'This user has used today’s share of the web search services, so these results are news headlines only. If the answer depends on more, say so plainly and ask the user for a link.';

export interface SearchOutcome {
  readonly hits: SearchHit[];
  readonly notice: string | null;
}

export interface LiveWebOptions {
  readonly keyless: Pick<WebToolDeps, 'search' | 'fetchPage'>;
  /** The signed-in user, for the daily cap. Null for the research agent. */
  readonly userId?: string | null;
  readonly env?: Env;
  readonly store?: HealthStore;
  readonly fetchImpl?: Fetch;
  readonly now?: () => number;
  /** Replaces the providers built from the environment; for tests. */
  readonly providers?: { readonly search: readonly SearchProvider[]; readonly page: readonly PageProvider[] };
  readonly onEvent?: (event: { provider: string | null; outcome: string; kind: 'search' | 'page' }) => void;
}

function buildSearch(env: Env, f: Fetch): SearchProvider[] {
  const make: Record<string, (key: string) => SearchProvider> = {
    tinyfish: (k) => createTinyFishSearch(k, f),
    tavily: (k) => createTavilySearch(k, f),
    firecrawl: (k) => createFirecrawlSearch(k, f),
    langsearch: (k) => createLangSearch(k, f),
  };
  return activeProviders(env, parseOrder(env.WEB_SEARCH_ORDER, DEFAULT_SEARCH_ORDER)).flatMap((id) => {
    const key = providerKey(env, id);
    const build = make[id];
    return key && build ? [build(key)] : [];
  });
}

function buildPage(env: Env, f: Fetch): PageProvider[] {
  const make: Record<string, (key: string) => PageProvider> = {
    tinyfish: (k) => createTinyFishPage(k, f),
    tavily: (k) => createTavilyPage(k, f),
    firecrawl: (k) => createFirecrawlPage(k, f),
  };
  return activeProviders(env, parseOrder(env.WEB_PAGE_ORDER, DEFAULT_PAGE_ORDER)).flatMap((id) => {
    const key = providerKey(env, id);
    const build = make[id];
    return key && build ? [build(key)] : [];
  });
}

/** Whether our own plain fetch failing is worth a provider's try: a refusal or a page with no text, never a missing page. */
export function worthProviderRetry(reason: string): boolean {
  return /HTTP (401|403|406|429|451|5\d\d)\b|no readable text|No text could be read/i.test(reason);
}

function toDocument(page: ReadPage, requestedUrl: string, maxChars: number): FetchedDocument {
  const text = page.text.trim();
  const truncated = text.length > maxChars;
  return { title: page.title, text: truncated ? `${text.slice(0, maxChars).trimEnd()}…` : text, truncated, url: requestedUrl, kind: 'html' };
}

/** The chain's own machinery (the shared store, for one) failing must never take search down: treat it as every provider failing. */
async function safely<T>(run: () => Promise<ChainResult<T>>): Promise<ChainResult<T>> {
  try {
    return await run();
  } catch {
    return { value: null, provider: null, attempts: [{ provider: null, outcome: 'transient' }] };
  }
}

export function createLiveWebDeps(options: LiveWebOptions): WebToolDeps & { searchDetailed: (query: string, signal?: AbortSignal) => Promise<SearchOutcome> } {
  const env: Env = options.env ?? process.env;
  const f: Fetch = options.fetchImpl ?? fetch;
  const searchProviders = options.providers?.search ?? buildSearch(env, f);
  const pageProviders = options.providers?.page ?? buildPage(env, f);
  const chain = (kind: 'search' | 'page', signal?: AbortSignal) =>
    chainOptions({ signal, env, userId: options.userId ?? null, store: options.store, now: options.now, kind, onEvent: (a) => (options.onEvent ? options.onEvent({ provider: a.provider, outcome: a.outcome, kind }) : reportProviderEvent(a)) });

  async function searchDetailed(query: string, cancel?: AbortSignal): Promise<SearchOutcome> {
    if (searchProviders.length === 0) return { hits: await options.keyless.search(query, cancel), notice: null };
    const candidates: Candidate<SearchHit[]>[] = searchProviders.map((p) => ({ id: p.id, call: (signal) => p.search(query, signal) }));
    const result = await safely(() => runChain(candidates, (hits) => hits.length > 0, chain('search', cancel)));
    if (result.value) return { hits: result.value, notice: null };
    const hits = await options.keyless.search(query, cancel);
    return { hits, notice: result.attempts.some((a) => a.outcome === 'user_cap') ? USER_CAP_NOTICE : DEGRADED_NOTICE };
  }

  async function fetchPage(url: string, maxChars: number, cancel?: AbortSignal): Promise<FetchResult> {
    const plain = await options.keyless.fetchPage(url, maxChars, cancel);
    const needsHelp = plain.ok ? plain.document.kind === 'html' && plain.document.text.length < MIN_USEFUL_PAGE_CHARS : worthProviderRetry(plain.reason);
    if (!needsHelp || pageProviders.length === 0) return plain;
    if (isNoProviderHost(url)) return plain.ok ? plain : { ok: false, reason: `${plain.reason}; ${NO_PROVIDER_REASON}` };

    const candidates: Candidate<ReadPage>[] = pageProviders.map((p) => ({ id: p.id, call: (signal) => p.read(url, signal) }));
    const result = await safely(() => runChain(candidates, (page) => page.text.trim().length >= MIN_PROVIDER_PAGE_CHARS, chain('page', cancel)));
    if (result.value) return { ok: true, document: toDocument(result.value, url, maxChars) };
    if (plain.ok) return plain;
    const userCapped = result.attempts.some((a) => a.outcome === 'user_cap');
    return { ok: false, reason: `${plain.reason}; ${userCapped ? 'the page-reading services are used up for this user today' : 'no page-reading service could open it either'}. Ask the user to paste the text or a different link` };
  }

  return { search: async (query, signal) => (await searchDetailed(query, signal)).hits, searchDetailed, fetchPage };
}
