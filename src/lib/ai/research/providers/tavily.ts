// Tavily: /search and /extract (Bearer key). Free plan: 1,000 credits a month. https://docs.tavily.com

import { z } from 'zod';
import { callJson, jsonHeaders, type Fetch } from './http';
import { toHits } from './hits';
import { failure, type PageProvider, type ReadPage, type ProviderResult, type SearchProvider } from './types';

const RESULTS = 8;
const searchBody = z.object({ results: z.array(z.object({ url: z.string(), title: z.string().nullish(), content: z.string().nullish() })) });
const extractBody = z.object({
  results: z.array(z.object({ url: z.string(), title: z.string().nullish(), raw_content: z.string().nullish() })),
  failed_results: z.array(z.object({ url: z.string().nullish(), error: z.string().nullish() })).default([]),
});

export function createTavilySearch(key: string, doFetch: Fetch = fetch): SearchProvider {
  return {
    id: 'tavily',
    async search(query, signal) {
      const call = await callJson(doFetch, 'https://api.tavily.com/search', { method: 'POST', headers: jsonHeaders({ Authorization: `Bearer ${key}` }), body: JSON.stringify({ query, max_results: RESULTS }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = searchBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      return { ok: true, value: toHits(parsed.data.results.map((r) => ({ url: r.url, title: r.title, snippet: r.content })), RESULTS), credits: 1 };
    },
  };
}

export function createTavilyPage(key: string, doFetch: Fetch = fetch): PageProvider {
  return {
    id: 'tavily',
    async read(url, signal): Promise<ProviderResult<ReadPage>> {
      const call = await callJson(doFetch, 'https://api.tavily.com/extract', { method: 'POST', headers: jsonHeaders({ Authorization: `Bearer ${key}` }), body: JSON.stringify({ urls: [url] }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = extractBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      const page = parsed.data.results[0];
      if (!page?.raw_content) return failure(parsed.data.failed_results.length > 0 ? 'blocked' : 'empty');
      return { ok: true, value: { title: page.title ?? '', text: page.raw_content, url: page.url }, credits: 1 };
    },
  };
}
