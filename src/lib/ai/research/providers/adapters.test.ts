import { describe, expect, it } from 'vitest';
import { createFirecrawlPage, createFirecrawlSearch } from './firecrawl';
import { createLangSearch } from './langsearch';
import { createTavilyPage, createTavilySearch } from './tavily';
import { createTinyFishPage, createTinyFishSearch, tinyFishErrorKind } from './tinyfish';
import type { Fetch } from './http';

const signal = new AbortController().signal;
/** A fetch that answers with a fixed status and body, and remembers what it was asked. */
function fake(status: number, json: unknown, headers: Record<string, string> = {}): { f: Fetch; seen: { url: string; init: RequestInit }[] } {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(typeof json === 'string' ? json : JSON.stringify(json), { status, headers });
  }) as Fetch;
  return { f, seen };
}
const longText = 'Reliance Industries reported results. '.repeat(30);

describe('TinyFish', () => {
  it('reads search results and sends the key only as a header', async () => {
    const { f, seen } = fake(200, { query: 'q', results: [{ position: 1, site_name: 'investor.reliance.com', title: 'Press Releases', snippet: 'Financial Results Oct 7', url: 'https://investor.reliance.com/news-events/press-releases' }, { url: 'ftp://nope', title: 'x' }] });
    const r = await createTinyFishSearch('KEY-1', f).search('reliance results', signal);
    expect(r).toMatchObject({ ok: true, credits: 1 });
    if (r.ok) expect(r.value).toEqual([{ title: 'Press Releases', url: 'https://investor.reliance.com/news-events/press-releases', snippet: 'Financial Results Oct 7', source: 'investor.reliance.com', date: null, readable: true }]);
    expect(seen[0]?.url).not.toContain('KEY-1');
    expect((seen[0]?.init.headers as Record<string, string>)['X-API-Key']).toBe('KEY-1');
  });
  it('reads a page, and names a refusal as blocked', async () => {
    const page = await createTinyFishPage('K', fake(200, { results: [{ url: 'https://a.test/', final_url: 'https://a.test/x', title: 'T', text: longText }], errors: [] }).f).read('https://a.test/', signal);
    expect(page).toMatchObject({ ok: true, value: { title: 'T', url: 'https://a.test/x' } });
    const blocked = await createTinyFishPage('K', fake(200, { results: [], errors: [{ url: 'https://a.test/', error: 'bot_blocked' }] }).f).read('https://a.test/', signal);
    expect(blocked).toEqual({ ok: false, failure: { kind: 'blocked' } });
  });
  it('maps its error codes', () => {
    expect(tinyFishErrorKind('bot_blocked')).toBe('blocked');
    expect(tinyFishErrorKind('empty_content')).toBe('empty');
    expect(tinyFishErrorKind('timeout')).toBe('transient');
  });
  it('turns a quota answer and a malformed answer into failures', async () => {
    expect(await createTinyFishSearch('K', fake(402, { error: 'no credits' }).f).search('q', signal)).toEqual({ ok: false, failure: { kind: 'exhausted' } });
    expect(await createTinyFishSearch('K', fake(200, { unexpected: true }).f).search('q', signal)).toEqual({ ok: false, failure: { kind: 'transient' } });
  });
});

describe('Tavily', () => {
  it('reads search results and an extracted page', async () => {
    const s = await createTavilySearch('K', fake(200, { results: [{ url: 'https://www.ril.com/a', title: 'AR', content: 'annual report text', score: 0.7, raw_content: null }] }).f).search('q', signal);
    expect(s.ok && s.value[0]).toMatchObject({ title: 'AR', snippet: 'annual report text', source: 'ril.com' });
    const p = await createTavilyPage('K', fake(200, { results: [{ url: 'https://a.test/', title: 'T', raw_content: longText }], failed_results: [] }).f).read('https://a.test/', signal);
    expect(p).toMatchObject({ ok: true, value: { text: longText } });
  });
  it('calls a failed extraction blocked, and a silent one empty', async () => {
    expect(await createTavilyPage('K', fake(200, { results: [], failed_results: [{ url: 'https://a.test/', error: 'x' }] }).f).read('https://a.test/', signal)).toEqual({ ok: false, failure: { kind: 'blocked' } });
    expect(await createTavilyPage('K', fake(200, { results: [], failed_results: [] }).f).read('https://a.test/', signal)).toEqual({ ok: false, failure: { kind: 'empty' } });
  });
  it('treats 432 as the plan being spent', async () => {
    expect(await createTavilySearch('K', fake(432, 'plan limit').f).search('q', signal)).toEqual({ ok: false, failure: { kind: 'exhausted' } });
  });
});

describe('Firecrawl', () => {
  it('counts the credits the provider reports', async () => {
    const s = await createFirecrawlSearch('K', fake(200, { success: true, data: { web: [{ url: 'https://www.chittorgarh.com/ipo', title: 'IPO', description: 'list', position: 1 }] }, creditsUsed: 2 }).f).search('q', signal);
    expect(s).toMatchObject({ ok: true, credits: 2 });
    const p = await createFirecrawlPage('K', fake(200, { success: true, data: { markdown: longText, metadata: { title: 'T', url: 'https://a.test/', statusCode: 200, creditsUsed: 1 } } }).f).read('https://a.test/', signal);
    expect(p).toMatchObject({ ok: true, credits: 1, value: { title: 'T' } });
  });
  it('calls a target error status blocked and no markdown empty', async () => {
    expect(await createFirecrawlPage('K', fake(200, { data: { markdown: 'x', metadata: { statusCode: 403 } } }).f).read('https://a.test/', signal)).toEqual({ ok: false, failure: { kind: 'blocked' } });
    expect(await createFirecrawlPage('K', fake(200, { data: { markdown: '', metadata: { statusCode: 200 } } }).f).read('https://a.test/', signal)).toEqual({ ok: false, failure: { kind: 'empty' } });
  });
  it('separates the free tier’s per-minute limit from running out of credits', async () => {
    expect(await createFirecrawlSearch('K', fake(429, 'Rate limit exceeded', { 'retry-after': '8' }).f).search('q', signal)).toEqual({ ok: false, failure: { kind: 'rate_limited', retryAfterMs: 8000 } });
    expect(await createFirecrawlSearch('K', fake(402, 'Insufficient credits').f).search('q', signal)).toEqual({ ok: false, failure: { kind: 'exhausted' } });
  });
});

describe('LangSearch', () => {
  it('reads results and keeps the publish date', async () => {
    const r = await createLangSearch('K', fake(200, { code: 200, data: { webPages: { value: [{ id: 'x', name: 'Q4 results', url: 'https://www.livemint.com/a', snippet: 's', datePublished: '2025-04-25T14:29:47.000Z' }] } } }).f).search('q', signal);
    expect(r.ok && r.value[0]).toMatchObject({ title: 'Q4 results', date: '2025-04-25', source: 'livemint.com' });
  });
  it('treats a network error as transient', async () => {
    const boom = (async () => { throw new Error('offline'); }) as Fetch;
    expect(await createLangSearch('K', boom).search('q', signal)).toEqual({ ok: false, failure: { kind: 'transient' } });
  });
});
