import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUserId = vi.fn<() => Promise<string | null>>();
const mockIsListedSymbol = vi.fn<(symbol: string) => Promise<boolean>>();
const mockAddSymbol = vi.fn();

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: () => mockUserId() }));
vi.mock('@/lib/security/listedSymbol', () => ({ isListedSymbol: (s: string) => mockIsListedSymbol(s) }));
vi.mock('@/lib/wishlists/userWishlists', () => ({ addSymbol: (...args: unknown[]) => mockAddSymbol(...args) }));

const { POST } = await import('./route');

function makeReq(body: unknown) {
  return new Request('https://x.test/api/watchlists/wl-1/symbols', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: 'wl-1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockUserId.mockResolvedValue('u1');
  mockIsListedSymbol.mockResolvedValue(true);
  mockAddSymbol.mockResolvedValue({ id: 'wl-1', name: 'Core', symbols: ['TCS'] });
});

describe('POST /api/watchlists/[id]/symbols', () => {
  it('returns 401 when unauthenticated', async () => {
    mockUserId.mockResolvedValue(null);
    const res = await POST(makeReq({ symbol: 'TCS' }), ctx);
    expect(res.status).toBe(401);
  });

  it('returns 422 for an invalid symbol pattern', async () => {
    const res = await POST(makeReq({ symbol: '../TCS' }), ctx);
    expect(res.status).toBe(422);
    expect(mockIsListedSymbol).not.toHaveBeenCalled();
  });

  it('returns 404 when the symbol is not listed (#712)', async () => {
    mockIsListedSymbol.mockResolvedValue(false);
    const res = await POST(makeReq({ symbol: 'NOSUCH' }), ctx);
    expect(res.status).toBe(404);
    expect(mockIsListedSymbol).toHaveBeenCalledWith('NOSUCH');
    expect(mockAddSymbol).not.toHaveBeenCalled();
  });

  it('adds a listed symbol and returns 200', async () => {
    const res = await POST(makeReq({ symbol: 'tcs' }), ctx);
    expect(res.status).toBe(200);
    expect(mockIsListedSymbol).toHaveBeenCalledWith('TCS');
    expect(mockAddSymbol).toHaveBeenCalledWith('u1', 'wl-1', 'tcs');
  });
});
