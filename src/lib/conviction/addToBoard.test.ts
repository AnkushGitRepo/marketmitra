import { afterEach, describe, expect, it, vi } from 'vitest';
import { addToBoard, loadBoardStatus, loadBoardSymbols } from './addToBoard';

function respond(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response;
}

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());

describe('loadBoardStatus', () => {
  it('says whether the symbol is already on the board, ignoring case', async () => {
    fetchMock.mockResolvedValue(respond({ data: [{ symbol: 'TCS' }] }));
    expect(await loadBoardStatus('tcs')).toBe('on_board');
    expect(await loadBoardStatus('INFY')).toBe('off_board');
  });

  it('finds an IPO by its lower-case slug, apart from a stock of the same text', async () => {
    fetchMock.mockResolvedValue(respond({ data: [{ kind: 'ipo', symbol: 'acme-ipo' }] }));
    expect(await loadBoardStatus('Acme-IPO', 'ipo')).toBe('on_board');
    expect(await loadBoardStatus('acme-ipo')).toBe('off_board');
  });

  it('is unavailable when the board cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(respond({ error: 'Not authenticated' }, false));
    expect(await loadBoardStatus('TCS')).toBe('unavailable');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await loadBoardStatus('TCS')).toBe('unavailable');
  });
});

describe('loadBoardSymbols', () => {
  it('returns every symbol on the board from one request, or null when it cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(respond({ data: [{ symbol: 'TCS' }, { symbol: 'INFY' }] }));
    expect(await loadBoardSymbols()).toEqual(new Set(['TCS', 'INFY']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(respond({}, false));
    expect(await loadBoardSymbols()).toBeNull();
  });
});

describe('addToBoard', () => {
  it('sends only the symbol, so nothing else about an entry can change', async () => {
    fetchMock.mockResolvedValue(respond({ data: {} }));
    expect(await addToBoard('TCS')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('/api/conviction', expect.objectContaining({ method: 'PUT', body: '{"symbol":"TCS"}' }));
  });

  it('returns the server message, or a plain one', async () => {
    fetchMock.mockResolvedValueOnce(respond({ error: 'Your board is full (200 entries).' }, false));
    expect(await addToBoard('TCS')).toBe('Your board is full (200 entries).');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await addToBoard('TCS')).toBe('Could not reach the server. Try again.');
  });
});
