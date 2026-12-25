import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getIpos, getIposOrNull } from './iposApi';

// The data service stores the status it read at the last refresh, so the dates have to decide at read time (#696).
const row = (slug: string, status: string, open: string | null, close: string | null) => ({
  slug, status, open_date: open, close_date: close, allotment_date: null, listing_date: null,
});

const ROWS = [
  row('stale-open', 'open', '2026-09-01', '2026-09-03'),
  row('stale-upcoming', 'upcoming', '2026-09-09', '2026-09-11'),
  row('still-open', 'open', '2026-09-08', '2026-09-12'),
  row('later', 'upcoming', '2026-09-20', '2026-09-22'),
];

describe('IPO status at read time', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 20:00 UTC on the 9th is already the 10th in India.
    vi.setSystemTime(new Date('2026-09-09T20:00:00Z'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(ROWS))));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('lists as open only the issues whose bidding window includes today', async () => {
    expect((await getIpos('open')).map((i) => i.slug)).toEqual(['stale-upcoming', 'still-open']);
  });

  it('reports an issue past its close date as closed', async () => {
    expect((await getIpos('closed')).map((i) => i.slug)).toEqual(['stale-open']);
    expect((await getIpos()).find((i) => i.slug === 'stale-open')?.status).toBe('closed');
  });

  it('filters after deriving, so the service is never asked to filter on its stored status', async () => {
    await getIpos('open');
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toMatch(/\/ipos$/);
  });

  it('still answers null when the service is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    expect(await getIposOrNull('open')).toBeNull();
  });
});
