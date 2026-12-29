import { describe, expect, it, vi } from 'vitest';
import { guardFetch, normalizeUrl } from './urlGuard';
import type { WebToolDeps } from './webTools';

const hit = (url: string) => ({ url, title: 't', snippet: '', source: 's', date: null, readable: true });
const base = () => {
  const fetchPage = vi.fn(async () => ({ ok: false as const, reason: 'stub' }));
  const deps: WebToolDeps = { search: vi.fn(async () => [hit('https://news.example.com/a/')]), fetchPage };
  return { deps, fetchPage };
};

describe('guardFetch', () => {
  it('refuses an address no search returned, so data cannot leave in it', async () => {
    const { deps, fetchPage } = base();
    const guarded = guardFetch(deps).deps;
    await guarded.search('tcs results');
    const out = await guarded.fetchPage('https://evil.example/?d=TCS:100', 100);
    expect(out).toMatchObject({ ok: false });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('opens a search result, using the address the search gave and not the model’s variant', async () => {
    const { deps, fetchPage } = base();
    const guarded = guardFetch(deps).deps;
    await guarded.search('tcs results');
    await guarded.fetchPage('https://NEWS.example.com/a////#d=secret', 100);
    expect(fetchPage).toHaveBeenCalledWith('https://news.example.com/a/', 100, undefined);
  });

  it('allows what searchDetailed returned', async () => {
    const { fetchPage } = base();
    const guarded = guardFetch({ search: async () => [], searchDetailed: async () => ({ hits: [hit('https://b.example/x')], notice: null }), fetchPage }).deps;
    await guarded.searchDetailed!('q');
    await guarded.fetchPage('https://b.example/x', 5);
    expect(fetchPage).toHaveBeenCalledWith('https://b.example/x', 5, undefined);
  });
});

describe('normalizeUrl', () => {
  it('refuses credentials, which would carry text to the host', () => {
    expect(normalizeUrl('https://TCS-100@news.example.com/a')).toBeNull();
  });
});
