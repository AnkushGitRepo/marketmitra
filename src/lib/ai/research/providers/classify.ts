// Turning an HTTP answer from a provider into "what should the chain do". Pure. The body is read only to tell a spent monthly quota from a
// per-minute limit; it is never stored or returned, because a provider's error text can echo what we sent.

import type { ProviderFailure } from './types';

const ONE_HOUR_MS = 3_600_000;
// Credits, a quota, a month, or a daily allowance (TinyFish: `free_allowance_exhausted`; LangSearch: "daily token allowance"). A per-minute limit says none of these.
const QUOTA_WORDS = /credit|quota|usage limit|plan('|’)?s? (set )?(usage )?limit|monthly|exceeded your|insufficient|allowance|exhausted|daily/i;

/** A `Retry-After` header as milliseconds: seconds, or an HTTP date. Null when absent or unreadable. */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** Null for a 2xx answer; otherwise the failure the chain should act on. */
export function classifyStatus(status: number, retryAfter: string | null, body: string, now: number = Date.now()): ProviderFailure | null {
  if (status >= 200 && status < 300) return null;
  const wait = parseRetryAfter(retryAfter, now);
  const withWait = (kind: ProviderFailure['kind']): ProviderFailure => (wait === null ? { kind } : { kind, retryAfterMs: wait });
  if (status === 401 || status === 403) return { kind: 'bad_key' };
  // 402 Payment Required (Firecrawl, others) and Tavily's 432/433 ("key or plan limit exceeded") mean the credits are spent.
  if (status === 402 || status === 432 || status === 433) return withWait('exhausted');
  if (status === 429) return (wait !== null && wait >= ONE_HOUR_MS) || QUOTA_WORDS.test(body) ? withWait('exhausted') : withWait('rate_limited');
  // Everything else (timeouts, 5xx, a 400 we sent wrongly, a 404) is not the provider's budget: only this call moves on.
  return { kind: 'transient' };
}
