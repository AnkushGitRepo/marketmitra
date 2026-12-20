// The web-access providers behind Mitra's `web_search` and `fetch_page` (#607). Every provider answers with a ProviderResult, never a
// thrown error, so the chain can decide what to do next from the kind of failure alone.

import type { SearchHit } from '../searchHits';

export type ProviderId = 'tinyfish' | 'tavily' | 'firecrawl' | 'langsearch';
export const PROVIDER_IDS: readonly ProviderId[] = ['tinyfish', 'tavily', 'firecrawl', 'langsearch'];

/**
 * Why a provider could not answer. It decides how long the provider is left alone:
 * - `exhausted`: out of credits for the period. Left alone for a long time, then one call probes again.
 * - `rate_limited`: too many calls per minute. Left alone briefly (the provider's Retry-After when it sends one).
 * - `bad_key`: our key was refused (401/403). Left alone for hours; it needs the maintainer.
 * - `transient`: a timeout, a 5xx or a bad answer. Only this call moves on; nothing is remembered.
 * - `blocked`: the provider reached the site and was refused. This call moves on; nothing is remembered.
 * - `empty`: a good answer with nothing useful in it. This call moves on; nothing is remembered.
 */
export type FailureKind = 'exhausted' | 'rate_limited' | 'bad_key' | 'transient' | 'blocked' | 'empty';

export interface ProviderFailure {
  readonly kind: FailureKind;
  /** How long the provider asked us to wait, when it said. */
  readonly retryAfterMs?: number;
}

export type ProviderResult<T> = { readonly ok: true; readonly value: T; readonly credits: number } | { readonly ok: false; readonly failure: ProviderFailure };

export interface ReadPage {
  readonly title: string;
  readonly text: string;
  /** The address the page ended at, when the provider reports it. */
  readonly url: string;
}

export interface SearchProvider {
  readonly id: ProviderId;
  search(query: string, signal: AbortSignal): Promise<ProviderResult<SearchHit[]>>;
}

export interface PageProvider {
  readonly id: ProviderId;
  read(url: string, signal: AbortSignal): Promise<ProviderResult<ReadPage>>;
}

export const failure = (kind: FailureKind, retryAfterMs?: number): ProviderResult<never> => ({ ok: false, failure: retryAfterMs === undefined ? { kind } : { kind, retryAfterMs } });
