import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getJsonOrThrow } from '@/lib/dashboard/fundamentalsApi';
import { groupMembers } from './groups';

vi.mock('@/lib/dashboard/fundamentalsApi', () => ({ getJsonOrThrow: vi.fn() }));

beforeEach(() => {
  vi.mocked(getJsonOrThrow).mockReset().mockResolvedValue([{ symbol: 'TCS' }, { symbol: 'INFY' }, { nope: 1 }]);
});

describe('groupMembers', () => {
  it('asks the screener for the largest companies of the sector', async () => {
    expect(await groupMembers('it')).toEqual(['TCS', 'INFY']);
    expect(vi.mocked(getJsonOrThrow).mock.calls[0][0]).toBe('/screener?sort_by=market_cap&order=desc&limit=25&sector=IT+-+Software');
  });

  it('takes no sector for the largest 100', async () => {
    await groupMembers('top100');
    expect(vi.mocked(getJsonOrThrow).mock.calls[0][0]).toBe('/screener?sort_by=market_cap&order=desc&limit=100');
  });

  it('fails loudly when the screener has nothing', async () => {
    vi.mocked(getJsonOrThrow).mockResolvedValue([]);
    await expect(groupMembers('banks')).rejects.toThrow(/No companies/);
  });
});
