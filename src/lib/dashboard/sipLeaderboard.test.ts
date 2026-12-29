import { describe, expect, it, vi } from 'vitest';
import type { StockSipRow } from '@/lib/screener/sipSchema';
import { fetchSipLeaderboard, loadingSipView, settledSipView } from './sipLeaderboard';

const rows = [{ symbol: 'TCS' }] as unknown as StockSipRow[];
const signal = new AbortController().signal;
const respond = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('fetchSipLeaderboard', () => {
  it('returns the rows of a successful response', async () => {
    const fetchImpl = respond({ success: true, data: { rows } });
    await expect(fetchSipLeaderboard('/x', signal, fetchImpl)).resolves.toEqual(rows);
    expect(fetchImpl).toHaveBeenCalledWith('/x', { signal });
  });

  it('returns an empty list when the filter matches nothing', async () => {
    await expect(fetchSipLeaderboard('/x', signal, respond({ success: true, data: { rows: [] } }))).resolves.toEqual([]);
  });

  it.each([
    ['a non-2xx status', respond({ success: true, data: { rows } }, 500)],
    ['an unsuccessful envelope', respond({ success: false, data: null })],
    ['a body without rows', respond({ success: true, data: {} })],
    ['a null body', respond(null)],
    ['a body that is not JSON', vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>'))],
    ['a network error', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'))],
  ])('rejects on %s', async (_name, fetchImpl) => {
    await expect(fetchSipLeaderboard('/x', signal, fetchImpl)).rejects.toThrow();
  });
});

describe('sip leaderboard view', () => {
  it('keeps the current rows while the next filter loads', () => {
    expect(loadingSipView({ status: 'ready', rows })).toEqual({ status: 'loading', rows });
  });

  it('drops the previous rows when the load fails', () => {
    expect(settledSipView(null)).toEqual({ status: 'error', rows: [] });
  });

  it('shows the new rows when the load succeeds', () => {
    expect(settledSipView(rows)).toEqual({ status: 'ready', rows });
  });
});
