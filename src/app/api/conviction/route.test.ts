import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn(async (): Promise<string | null> => 'u1');
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));

const isPriceableSymbol = vi.fn(async (symbol: string): Promise<boolean> => symbol !== 'NOSUCH');
vi.mock('@/lib/alerts/symbolCheck', () => ({ isPriceableSymbol }));

const entry = { id: 'e1', symbol: 'TCS', tag: 'high', waitFor: null, targetPrice: 3800, targetDirection: 'at_or_below', noteId: null };
const upsertEntry = vi.fn(async (): Promise<typeof entry | null> => entry);
const deleteEntry = vi.fn(async () => true);
const listEntries = vi.fn(async (): Promise<object[]> => [entry]);
vi.mock('@/lib/conviction/store', () => ({ listEntries, upsertEntry, deleteEntry }));

const getIpos = vi.fn(async (): Promise<{ slug: string; name: string; status: string }[] | null> => [{ slug: 'acme-ipo', name: 'Acme Ltd', status: 'upcoming' }]);
vi.mock('@/lib/dashboard/iposApi', () => ({ getIposOrNull: getIpos }));

const getFundStrict = vi.fn(async (code: number): Promise<{ base_name: string } | null> => (code === 122639 ? { base_name: 'Acme Flexi Cap' } : null));
vi.mock('@/lib/funds/api', () => ({ getFundStrict }));

const { GET, PUT } = await import('./route');
const { DataServiceUnavailableError } = await import('@/lib/dashboard/dataServiceError');
const { DELETE } = await import('./[symbol]/route');

const put = (body: unknown) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify(body) }));
const del = (symbol: string) => DELETE(new Request('http://x', { method: 'DELETE' }), { params: Promise.resolve({ symbol }) });

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
  isPriceableSymbol.mockImplementation(async (symbol: string) => symbol !== 'NOSUCH');
});

describe('/api/conviction', () => {
  it('requires a signed-in user on every method', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await put({ symbol: 'TCS' })).status).toBe(401);
    expect((await del('TCS')).status).toBe(401);
  });

  it('lists entries in the standard envelope', async () => {
    const body = await (await GET()).json();
    expect(body).toEqual({ success: true, data: [entry], error: null });
  });

  it('rejects a bad target before touching the store', async () => {
    for (const bad of [{ symbol: 'TCS', targetPrice: 0 }, { symbol: 'TCS', targetPrice: -5 }, { symbol: '' }, { symbol: 'TCS', tag: 'high', waitFor: 'x' }]) {
      expect((await put(bad)).status).toBe(422);
    }
    expect(upsertEntry).not.toHaveBeenCalled();
  });

  it('answers 404 for an unlisted stock symbol (#712)', async () => {
    const res = await put({ symbol: 'nosuch', tag: 'tracking' });
    expect(res.status).toBe(404);
    expect(isPriceableSymbol).toHaveBeenCalledWith('NOSUCH');
    expect(upsertEntry).not.toHaveBeenCalled();
  });

  it('refuses a P/E level on an index, which has no P/E and could never fire (#1016)', async () => {
    const res = await put({ symbol: 'nifty 50', maxPe: 20 });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('NIFTY 50 is an index, which has no P/E here. Leave the P/E level empty.');
    expect(upsertEntry).not.toHaveBeenCalled();
    expect((await put({ symbol: 'nifty 50', maxPe: null })).status).toBe(200);
  });

  it('saves a valid entry with an upper-cased symbol', async () => {
    expect((await put({ symbol: ' tcs ', targetPrice: 3800 })).status).toBe(200);
    expect(isPriceableSymbol).toHaveBeenCalledWith('TCS');
    expect(upsertEntry).toHaveBeenCalledWith('u1', expect.objectContaining({ symbol: 'TCS', targetPrice: 3800 }));
  });

  it('answers 409 when the board is full', async () => {
    upsertEntry.mockResolvedValueOnce(null);
    expect((await put({ symbol: 'TCS' })).status).toBe(409);
  });

  it('answers 404 when there is nothing to remove', async () => {
    deleteEntry.mockResolvedValueOnce(false);
    expect((await del('NOPE')).status).toBe(404);
    expect((await del('TCS')).status).toBe(200);
  });

  describe('a fund', () => {
    const outage = () => getFundStrict.mockRejectedValueOnce(new DataServiceUnavailableError('/funds/122639'));

    it('takes its name from the data service', async () => {
      expect((await put({ kind: 'fund', symbol: '122639' })).status).toBe(200);
      expect(upsertEntry).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'fund', name: 'Acme Flexi Cap' }));
    });

    it('answers 404 for an unknown scheme', async () => {
      expect((await put({ kind: 'fund', symbol: '999999' })).status).toBe(404);
      expect(upsertEntry).not.toHaveBeenCalled();
    });

    it('answers 502, not 404, when the data service did not answer (#1054)', async () => {
      outage();
      const res = await put({ kind: 'fund', symbol: '122639' });
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe('The data service did not answer. Try again shortly.');
      expect(upsertEntry).not.toHaveBeenCalled();
    });

    it('still edits a fund already on the board during an outage (#1054)', async () => {
      outage();
      listEntries.mockResolvedValueOnce([{ ...entry, kind: 'fund', symbol: '122639' }]);
      expect((await put({ kind: 'fund', symbol: '122639', tag: 'high' })).status).toBe(200);
      expect(upsertEntry).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'fund', symbol: '122639', tag: 'high' }));
    });
  });

  describe('an IPO', () => {
    it('takes its name and alert from the data service, not the request', async () => {
      expect((await put({ kind: 'ipo', symbol: 'Acme-IPO', name: 'Spoofed' })).status).toBe(200);
      expect(upsertEntry).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ kind: 'ipo', symbol: 'acme-ipo', name: 'Acme Ltd', ipoTrigger: 'opens' })
      );
    });

    it('answers 404 for an IPO that is not listed and not already on the board', async () => {
      const res = await put({ kind: 'ipo', symbol: 'unknown-ipo' });
      expect(res.status).toBe(404);
      expect(upsertEntry).not.toHaveBeenCalled();
    });

    it('answers 502, not 404, when the data service did not answer (#1039)', async () => {
      getIpos.mockResolvedValueOnce(null);
      const res = await put({ kind: 'ipo', symbol: 'unknown-ipo' });
      expect(res.status).toBe(502);
      expect((await res.json()).error).toBe('The data service did not answer. Try again shortly.');
      expect(upsertEntry).not.toHaveBeenCalled();
    });

    it('still edits an IPO already on the board during an outage (#1039)', async () => {
      getIpos.mockResolvedValueOnce(null);
      listEntries.mockResolvedValueOnce([{ ...entry, kind: 'ipo', symbol: 'acme-ipo' }]);
      expect((await put({ kind: 'ipo', symbol: 'acme-ipo', tag: 'high' })).status).toBe(200);
      expect(upsertEntry).toHaveBeenCalledWith('u1', expect.objectContaining({ kind: 'ipo', symbol: 'acme-ipo' }));
    });

    it('rejects a price target', async () => {
      expect((await put({ kind: 'ipo', symbol: 'acme-ipo', targetPrice: 100 })).status).toBe(422);
    });

    it('removes by slug with ?kind=ipo', async () => {
      const res = await DELETE(new Request('http://x?kind=ipo', { method: 'DELETE' }), { params: Promise.resolve({ symbol: 'acme-ipo' }) });
      expect(res.status).toBe(200);
      expect(deleteEntry).toHaveBeenCalledWith('u1', 'acme-ipo', 'ipo');
    });
  });
});
