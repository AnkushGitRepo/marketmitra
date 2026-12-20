// TinyFish: TinySearch (GET, `X-API-Key`) and TinyFetch (POST, markdown). https://docs.tinyfish.ai — free terms to be confirmed, so it is one
// provider in the chain, never the only one.

import { z } from 'zod';
import { callJson, jsonHeaders, type Fetch } from './http';
import { toHits } from './hits';
import { failure, type PageProvider, type ProviderResult, type ReadPage, type SearchProvider } from './types';

const RESULTS = 8;
const searchBody = z.object({ results: z.array(z.object({ url: z.string(), title: z.string().nullish(), snippet: z.string().nullish() })) });
const fetchBody = z.object({
  results: z.array(z.object({ url: z.string(), final_url: z.string().nullish(), title: z.string().nullish(), text: z.unknown() })),
  errors: z.array(z.object({ url: z.string().nullish(), error: z.string() })).default([]),
});

export function createTinyFishSearch(key: string, doFetch: Fetch = fetch): SearchProvider {
  return {
    id: 'tinyfish',
    async search(query, signal) {
      const call = await callJson(doFetch, `https://api.search.tinyfish.ai?query=${encodeURIComponent(query)}`, { headers: { 'X-API-Key': key, Accept: 'application/json' } }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = searchBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      return { ok: true, value: toHits(parsed.data.results.map((r) => ({ url: r.url, title: r.title, snippet: r.snippet })), RESULTS), credits: 1 };
    },
  };
}

/** TinyFetch names why it could not read a page; a refusal or an empty page is not worth resting the provider for. */
export function tinyFishErrorKind(code: string): 'blocked' | 'empty' | 'transient' {
  if (code === 'bot_blocked' || code === 'login_required') return 'blocked';
  if (code === 'empty_content' || code === 'page_not_found' || code === 'content_too_large' || code === 'invalid_url' || code === 'target_http_error') return 'empty';
  return 'transient';
}

export function createTinyFishPage(key: string, doFetch: Fetch = fetch): PageProvider {
  return {
    id: 'tinyfish',
    async read(url, signal): Promise<ProviderResult<ReadPage>> {
      const call = await callJson(doFetch, 'https://api.fetch.tinyfish.ai', { method: 'POST', headers: jsonHeaders({ 'X-API-Key': key }), body: JSON.stringify({ urls: [url], format: 'markdown' }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = fetchBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      const page = parsed.data.results[0];
      if (!page || typeof page.text !== 'string') return failure(tinyFishErrorKind(parsed.data.errors[0]?.error ?? 'empty_content'));
      return { ok: true, value: { title: page.title ?? '', text: page.text, url: page.final_url ?? page.url }, credits: 1 };
    },
  };
}
