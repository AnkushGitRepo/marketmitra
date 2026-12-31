import { beforeEach, describe, expect, it, vi } from 'vitest';

const runScreenerPage = vi.fn();
vi.mock('@/lib/dashboard/screener', () => ({ runScreenerPage }));

const { GET: list } = await import('./route');
const { GET: exportCsv } = await import('./export/route');

const row = (symbol: string) => ({ symbol, name: symbol });
const req = (path: string) => new Request(`http://localhost${path}`);

beforeEach(() => runScreenerPage.mockReset());

describe('GET /api/screener', () => {
  it('returns the rows with the total in a header', async () => {
    runScreenerPage.mockResolvedValue({ rows: [row('TCS')], total: 7 });
    const res = await list(req('/api/screener?pe_max=20'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-total-count')).toBe('7');
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=300, stale-while-revalidate=600');
    expect(await res.json()).toHaveLength(1);
  });

  it('answers 502 when the data service is down, not a healthy empty list', async () => {
    runScreenerPage.mockResolvedValue({ rows: [], total: 0, unavailable: true });
    const res = await list(req('/api/screener'));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'data_unavailable' });
  });

  it('keeps a real empty result as 200 []', async () => {
    runScreenerPage.mockResolvedValue({ rows: [], total: 0 });
    const res = await list(req('/api/screener?pe_max=1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it('rejects a bad filter with 400', async () => {
    expect((await list(req('/api/screener?pe_max=abc'))).status).toBe(400);
  });
});

describe('GET /api/screener/export', () => {
  it('pages through every row and answers a CSV', async () => {
    runScreenerPage.mockResolvedValue({ rows: [row('TCS'), row('INFY')], total: 2 });
    const res = await exportCsv(req('/api/screener/export'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const text = await res.text();
    expect(text).toContain('TCS');
    expect(text).toContain('INFY');
  });

  it('answers 502, not a header-only file, when the data service is down', async () => {
    runScreenerPage.mockResolvedValue({ rows: [], total: 0, unavailable: true });
    const res = await exportCsv(req('/api/screener/export'));
    expect(res.status).toBe(502);
  });

  it('stops asking when a later page fails and does not hand back a partial file as complete', async () => {
    runScreenerPage
      .mockResolvedValueOnce({ rows: Array.from({ length: 500 }, (_, i) => row(`S${i}`)), total: 900 })
      .mockResolvedValueOnce({ rows: [], total: 0, unavailable: true });
    const res = await exportCsv(req('/api/screener/export'));
    expect(res.status).toBe(502);
  });

  it('marks a file cut at 5,000 rows, and only that one (#686)', async () => {
    runScreenerPage.mockImplementation(async ({ offset }: { offset: number }) => ({
      rows: Array.from({ length: 500 }, (_, i) => row(`S${offset + i}`)),
      total: 6000,
    }));
    const cut = await exportCsv(req('/api/screener/export'));
    expect(cut.headers.get('x-truncated')).toBe('true');
    runScreenerPage.mockReset();
    runScreenerPage.mockResolvedValue({ rows: [row('TCS')], total: 1 });
    expect((await exportCsv(req('/api/screener/export'))).headers.get('x-truncated')).toBeNull();
  });
});
