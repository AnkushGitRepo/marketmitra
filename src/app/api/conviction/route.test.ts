import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUserId = vi.fn<() => Promise<string | null>>();
const mockIsListedSymbol = vi.fn<(symbol: string) => Promise<boolean>>();
const mockUpsertEntry = vi.fn();

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: () => mockUserId() }));
vi.mock('@/lib/security/listedSymbol', () => ({ isListedSymbol: (s: string) => mockIsListedSymbol(s) }));
vi.mock('@/lib/funds/api', () => ({ getFund: vi.fn() }));
vi.mock('@/lib/dashboard/iposApi', () => ({ getIpos: vi.fn(async () => []) }));
vi.mock('@/lib/conviction/store', () => ({
  listEntries: vi.fn(async () => []),
  upsertEntry: (...args: unknown[]) => mockUpsertEntry(...args),
}));

const { PUT } = await import('./route');

function makeReq(body: unknown) {
  return new Request('https://x.test/api/conviction', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUserId.mockResolvedValue('u1');
  mockIsListedSymbol.mockResolvedValue(true);
  mockUpsertEntry.mockResolvedValue({ symbol: 'TCS', kind: 'stock', tag: 'high' });
});

describe('PUT /api/conviction', () => {
  it('returns 401 when unauthenticated', async () => {
    mockUserId.mockResolvedValue(null);
    const res = await PUT(makeReq({ symbol: 'TCS', tag: 'high' }));
    expect(res.status).toBe(401);
  });

  it('returns 404 when a stock symbol is not listed (#712)', async () => {
    mockIsListedSymbol.mockResolvedValue(false);
    const res = await PUT(makeReq({ symbol: 'NOSUCH', tag: 'tracking' }));
    expect(res.status).toBe(404);
    expect(mockIsListedSymbol).toHaveBeenCalledWith('NOSUCH');
    expect(mockUpsertEntry).not.toHaveBeenCalled();
  });

  it('saves a listed stock entry and returns 200', async () => {
    const res = await PUT(makeReq({ symbol: 'tcs', tag: 'high' }));
    expect(res.status).toBe(200);
    expect(mockIsListedSymbol).toHaveBeenCalledWith('TCS');
    expect(mockUpsertEntry).toHaveBeenCalledWith('u1', { symbol: 'TCS', tag: 'high' });
  });
});
