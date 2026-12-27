import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCurrentUserId = vi.fn();
const mockListUsage = vi.fn();
const mockLogEvent = vi.fn();

vi.mock('@/lib/currentUserId', () => ({
  getCurrentUserId: (opts: unknown) => mockGetCurrentUserId(opts),
}));

vi.mock('@/lib/costs/ledger', () => ({
  OPERATOR: 'operator',
  utcDay: (d: Date = new Date()) => d.toISOString().slice(0, 10),
  listUsage: (...args: unknown[]) => mockListUsage(...args),
}));

vi.mock('@/lib/system/eventLog', () => ({
  logEvent: (entry: unknown) => mockLogEvent(entry),
}));

import { GET } from './route';

describe('GET /api/settings/usage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUserId.mockResolvedValue('user_1');
    mockLogEvent.mockResolvedValue(undefined);
  });

  it('returns 401 when unauthenticated', async () => {
    mockGetCurrentUserId.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mockGetCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it('sums only aiCall rows over 30 days', async () => {
    mockListUsage.mockResolvedValue([
      { metric: 'aiCall', calls: 3, inputTokens: 100, outputTokens: 50 },
      { metric: 'email', calls: 5, inputTokens: 0, outputTokens: 0 },
    ]);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; data: { days: number; calls: number; inputTokens: number; outputTokens: number } };
    expect(body.success).toBe(true);
    expect(body.data.days).toBe(30);
    expect(body.data.calls).toBe(3);
    expect(body.data.inputTokens).toBe(100);
    expect(body.data.outputTokens).toBe(50);
  });

  it('logs the error via logEvent and returns 503 when reading fails', async () => {
    mockListUsage.mockRejectedValue(new Error('db timeout'));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(mockLogEvent).toHaveBeenCalledTimes(1);
  });
});
