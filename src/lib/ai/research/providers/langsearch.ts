// LangSearch: POST /v1/web-search (Bearer key). Search only, free with a key; its limits are not published, so it is the last provider
// tried and its own 429/402 answers decide when to leave it alone. https://docs.langsearch.com

import { z } from 'zod';
import { callJson, jsonHeaders, type Fetch } from './http';
import { toHits } from './hits';
import { failure, type SearchProvider } from './types';

const RESULTS = 8;
const body = z.object({
  data: z.object({
    webPages: z.object({ value: z.array(z.object({ url: z.string(), name: z.string().nullish(), snippet: z.string().nullish(), datePublished: z.string().nullish() })).default([]) }).default({ value: [] }),
  }),
});

export function createLangSearch(key: string, doFetch: Fetch = fetch): SearchProvider {
  return {
    id: 'langsearch',
    async search(query, signal) {
      const call = await callJson(doFetch, 'https://api.langsearch.com/v1/web-search', { method: 'POST', headers: jsonHeaders({ Authorization: `Bearer ${key}` }), body: JSON.stringify({ query, count: RESULTS, freshness: 'noLimit' }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = body.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      return { ok: true, value: toHits(parsed.data.data.webPages.value.map((r) => ({ url: r.url, title: r.name, snippet: r.snippet, date: r.datePublished })), RESULTS), credits: 1 };
    },
  };
}
