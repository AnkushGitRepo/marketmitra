import { describe, expect, it } from 'vitest';
import type { FetchResult } from '../fetchDocument';
import type { SearchHit } from '../searchHits';
import { createMemoryStore } from './health';
import { createLiveWebDeps, DEGRADED_NOTICE, MIN_PROVIDER_PAGE_CHARS, USER_CAP_NOTICE, worthProviderRetry } from './index';
import type { PageProvider, ProviderResult, ReadPage, SearchProvider } from './types';

const hit = (url: string): SearchHit => ({ title: 't', url, snippet: '', source: 'x', date: null, readable: true });
const long = 'x'.repeat(MIN_PROVIDER_PAGE_CHARS + 50);
const page = (text: string): ProviderResult<ReadPage> => ({ ok: true, value: { title: 'T', text, url: 'https://p.test/' }, credits: 1 });

function search(id: SearchProvider['id'], result: ProviderResult<SearchHit[]>): SearchProvider & { calls: number } {
  const p = { id, calls: 0, async search() { p.calls += 1; return result; } };
  return p;
}
function reader(id: PageProvider['id'], result: ProviderResult<ReadPage>): PageProvider & { calls: number } {
  const p = { id, calls: 0, async read() { p.calls += 1; return result; } };
  return p;
}
function keyless(over: { hits?: SearchHit[]; fetch?: FetchResult } = {}) {
  const spy = { searches: 0, fetches: 0 };
  return {
    spy,
    deps: {
      async search() { spy.searches += 1; return over.hits ?? [hit('https://news.google.com/x')]; },
      async fetchPage(): Promise<FetchResult> { spy.fetches += 1; return over.fetch ?? { ok: true, document: { title: 't', text: long, truncated: false, url: 'https://p.test/', kind: 'html' } }; },
    },
  };
}
const refused: FetchResult = { ok: false, reason: 'The site answered HTTP 403' };

describe('search', () => {
  it('with no providers set up behaves as before: keyless, and no notice', async () => {
    const k = keyless();
    const r = await createLiveWebDeps({ keyless: k.deps, env: {}, store: createMemoryStore(), providers: { search: [], page: [] } }).searchDetailed('q');
    expect(r.notice).toBeNull();
    expect(k.spy.searches).toBe(1);
  });
  it('uses the first provider that answers and never touches the keyless path', async () => {
    const k = keyless();
    const a = search('tinyfish', { ok: true, value: [hit('https://a.test/')], credits: 1 });
    const b = search('tavily', { ok: true, value: [hit('https://b.test/')], credits: 1 });
    const r = await createLiveWebDeps({ keyless: k.deps, store: createMemoryStore(), providers: { search: [a, b], page: [] } }).searchDetailed('q');
    expect(r.hits[0]?.url).toBe('https://a.test/');
    expect(r.notice).toBeNull();
    expect([b.calls, k.spy.searches]).toEqual([0, 0]);
  });
  it('falls through a spent provider to the next, and rests the spent one', async () => {
    const store = createMemoryStore();
    const a = search('tinyfish', { ok: false, failure: { kind: 'exhausted' } });
    const b = search('tavily', { ok: true, value: [hit('https://b.test/')], credits: 1 });
    const deps = createLiveWebDeps({ keyless: keyless().deps, store, providers: { search: [a, b], page: [] } });
    expect((await deps.searchDetailed('one')).hits[0]?.url).toBe('https://b.test/');
    await deps.searchDetailed('two');
    expect(a.calls).toBe(1);
  });
  it('tells the model so when every provider failed and the headlines are all there is', async () => {
    const k = keyless();
    const a = search('tinyfish', { ok: false, failure: { kind: 'exhausted' } });
    const b = search('tavily', { ok: false, failure: { kind: 'transient' } });
    const r = await createLiveWebDeps({ keyless: k.deps, store: createMemoryStore(), providers: { search: [a, b], page: [] } }).searchDetailed('q');
    expect(r.notice).toBe(DEGRADED_NOTICE);
    expect(k.spy.searches).toBe(1);
  });
  it('moves on from a provider that returns no results at all', async () => {
    const a = search('tinyfish', { ok: true, value: [], credits: 1 });
    const b = search('tavily', { ok: true, value: [hit('https://b.test/')], credits: 1 });
    expect((await createLiveWebDeps({ keyless: keyless().deps, store: createMemoryStore(), providers: { search: [a, b], page: [] } }).searchDetailed('q')).hits[0]?.url).toBe('https://b.test/');
  });
  it('gives a user past their daily share the keyless path and says why', async () => {
    const store = createMemoryStore();
    const a = search('tinyfish', { ok: true, value: [hit('https://a.test/')], credits: 1 });
    const deps = createLiveWebDeps({ keyless: keyless().deps, store, userId: 'u1', env: { WEB_PROVIDER_USER_DAILY_CAP: '1' }, providers: { search: [a], page: [] } });
    expect((await deps.searchDetailed('one')).notice).toBeNull();
    expect((await deps.searchDetailed('two')).notice).toBe(USER_CAP_NOTICE);
    expect(a.calls).toBe(1);
  });
  it('lets the keyless failure through, as before, when it has nothing to fall back on', async () => {
    const k = { search: async () => { throw new Error('both search sources failed'); }, fetchPage: async (): Promise<FetchResult> => refused };
    const deps = createLiveWebDeps({ keyless: k, store: createMemoryStore(), providers: { search: [search('tavily', { ok: false, failure: { kind: 'transient' } })], page: [] } });
    await expect(deps.searchDetailed('q')).rejects.toThrow();
  });
});

describe('fetchPage', () => {
  it('returns our own fetch when it worked and never calls a provider', async () => {
    const p = reader('tinyfish', page(long));
    const r = await createLiveWebDeps({ keyless: keyless().deps, store: createMemoryStore(), providers: { search: [], page: [p] } }).fetchPage('https://p.test/', 10_000);
    expect(r.ok).toBe(true);
    expect(p.calls).toBe(0);
  });
  it.each(['The site answered HTTP 403', 'The site answered HTTP 406', 'The page has no readable text (it may need JavaScript)', 'No text could be read from the PDF (it may be a scan)'])(
    'asks a provider after “%s”',
    async (reason) => {
      const p = reader('tinyfish', page(long));
      const r = await createLiveWebDeps({ keyless: keyless({ fetch: { ok: false, reason } }).deps, store: createMemoryStore(), providers: { search: [], page: [p] } }).fetchPage('https://p.test/', 10_000);
      expect(r.ok && r.document.text).toBe(long);
      expect(p.calls).toBe(1);
    },
  );
  it('does not ask a provider about a page that does not exist', async () => {
    const p = reader('tinyfish', page(long));
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: { ok: false, reason: 'The site answered HTTP 404' } }).deps, store: createMemoryStore(), providers: { search: [], page: [p] } }).fetchPage('https://p.test/', 10_000);
    expect(r.ok).toBe(false);
    expect(p.calls).toBe(0);
  });
  it('asks a provider when our own fetch got almost nothing (a block page), and keeps ours if the provider is no better', async () => {
    const thin: FetchResult = { ok: true, document: { title: '', text: 'Access Denied', truncated: false, url: 'https://p.test/', kind: 'html' } };
    const better = await createLiveWebDeps({ keyless: keyless({ fetch: thin }).deps, store: createMemoryStore(), providers: { search: [], page: [reader('tavily', page(long))] } }).fetchPage('https://p.test/', 10_000);
    expect(better.ok && better.document.text).toBe(long);
    const same = await createLiveWebDeps({ keyless: keyless({ fetch: thin }).deps, store: createMemoryStore(), providers: { search: [], page: [reader('tavily', page('tiny'))] } }).fetchPage('https://p.test/', 10_000);
    expect(same.ok && same.document.text).toBe('Access Denied');
  });
  it('moves on from a provider whose page is too short to be a read', async () => {
    const a = reader('tavily', page('x'.repeat(402)));
    const b = reader('firecrawl', page(long));
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: refused }).deps, store: createMemoryStore(), providers: { search: [], page: [a, b] } }).fetchPage('https://p.test/', 10_000);
    expect(r.ok && r.document.text).toBe(long);
    expect([a.calls, b.calls]).toEqual([1, 1]);
  });
  it('never sends BSE or NSE to a provider and asks the user for the filing', async () => {
    const p = reader('firecrawl', page(long));
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: { ok: false, reason: 'The site answered HTTP 403' } }).deps, store: createMemoryStore(), providers: { search: [], page: [p] } }).fetchPage('https://www.bseindia.com/x', 10_000);
    expect(p.calls).toBe(0);
    expect(!r.ok && r.reason).toContain('paste the filing');
  });
  it('says plainly that nothing could open the page when every provider failed', async () => {
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: refused }).deps, store: createMemoryStore(), providers: { search: [], page: [reader('tinyfish', { ok: false, failure: { kind: 'blocked' } })] } }).fetchPage('https://p.test/', 10_000);
    expect(!r.ok && r.reason).toMatch(/HTTP 403.*no page-reading service could open it/);
  });
  it('cuts a long provider page to the requested length', async () => {
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: refused }).deps, store: createMemoryStore(), providers: { search: [], page: [reader('tinyfish', page('y'.repeat(5000)))] } }).fetchPage('https://p.test/', 1000);
    expect(r.ok && r.document.truncated).toBe(true);
    expect(r.ok && r.document.text.length).toBeLessThanOrEqual(1001);
  });
  it('reports the requested address, not one the provider chose', async () => {
    const odd: ProviderResult<ReadPage> = { ok: true, value: { title: 'T', text: long, url: 'https://elsewhere.test/' }, credits: 1 };
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: refused }).deps, store: createMemoryStore(), providers: { search: [], page: [reader('tinyfish', odd)] } }).fetchPage('https://p.test/', 10_000);
    expect(r.ok && r.document.url).toBe('https://p.test/');
  });
});

describe('when the shared store is down', () => {
  const broken = { state: async () => { throw new Error('mongo down'); }, rest: async () => { throw new Error('mongo down'); }, addCredits: async () => { throw new Error('mongo down'); }, addUserCall: async () => { throw new Error('mongo down'); } };
  it('still searches by the keyless path, with the notice', async () => {
    const k = keyless();
    const r = await createLiveWebDeps({ keyless: k.deps, store: broken, providers: { search: [search('tavily', { ok: true, value: [hit('https://a.test/')], credits: 1 })], page: [] } }).searchDetailed('q');
    expect(k.spy.searches).toBe(1);
    expect(r.notice).toBe(DEGRADED_NOTICE);
  });
  it('still returns our own page', async () => {
    const r = await createLiveWebDeps({ keyless: keyless({ fetch: refused }).deps, store: broken, providers: { search: [], page: [reader('tinyfish', page(long))] } }).fetchPage('https://p.test/', 1000);
    expect(!r.ok && r.reason).toMatch(/HTTP 403/);
  });
});

describe('worthProviderRetry', () => {
  it('retries refusals and empty pages but not missing pages or oversized ones', () => {
    for (const r of ['The site answered HTTP 401', 'The site answered HTTP 451', 'The site answered HTTP 503']) expect(worthProviderRetry(r)).toBe(true);
    for (const r of ['The site answered HTTP 404', 'The site answered HTTP 410', 'The document is too large to read', 'Too many redirects']) expect(worthProviderRetry(r)).toBe(false);
  });
});
