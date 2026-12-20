// Firecrawl: /v2/search and /v2/scrape (Bearer key). Free plan: 1,000 credits a month and about 10 requests a minute; a search costs 2
// credits per 10 results. It renders JavaScript, so it is the provider for pages the others cannot read. https://docs.firecrawl.dev

import { z } from 'zod';
import { callJson, jsonHeaders, type Fetch } from './http';
import { toHits } from './hits';
import { failure, type PageProvider, type ProviderResult, type ReadPage, type SearchProvider } from './types';

const RESULTS = 8;
const SEARCH_CREDITS = 2;
const SCRAPE_CREDITS = 1;
const searchBody = z.object({
  data: z.object({ web: z.array(z.object({ url: z.string(), title: z.string().nullish(), description: z.string().nullish() })).default([]) }),
  creditsUsed: z.number().optional(),
});
const scrapeBody = z.object({
  data: z.object({
    markdown: z.string().nullish(),
    metadata: z.object({ title: z.string().nullish(), sourceURL: z.string().nullish(), url: z.string().nullish(), statusCode: z.number().nullish(), creditsUsed: z.number().nullish() }).default({}),
  }),
});

export function createFirecrawlSearch(key: string, doFetch: Fetch = fetch): SearchProvider {
  return {
    id: 'firecrawl',
    async search(query, signal) {
      const call = await callJson(doFetch, 'https://api.firecrawl.dev/v2/search', { method: 'POST', headers: jsonHeaders({ Authorization: `Bearer ${key}` }), body: JSON.stringify({ query, limit: RESULTS }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = searchBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      return { ok: true, value: toHits(parsed.data.data.web.map((r) => ({ url: r.url, title: r.title, snippet: r.description })), RESULTS), credits: parsed.data.creditsUsed ?? SEARCH_CREDITS };
    },
  };
}

export function createFirecrawlPage(key: string, doFetch: Fetch = fetch): PageProvider {
  return {
    id: 'firecrawl',
    async read(url, signal): Promise<ProviderResult<ReadPage>> {
      const call = await callJson(doFetch, 'https://api.firecrawl.dev/v2/scrape', { method: 'POST', headers: jsonHeaders({ Authorization: `Bearer ${key}` }), body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }) }, signal);
      if (!call.ok) return { ok: false, failure: call.failure };
      const parsed = scrapeBody.safeParse(call.json);
      if (!parsed.success) return failure('transient');
      const { markdown, metadata } = parsed.data.data;
      if ((metadata.statusCode ?? 200) >= 400) return failure('blocked');
      if (!markdown) return failure('empty');
      return { ok: true, value: { title: metadata.title ?? '', text: markdown, url: metadata.url ?? metadata.sourceURL ?? url }, credits: metadata.creditsUsed ?? SCRAPE_CREDITS };
    },
  };
}
