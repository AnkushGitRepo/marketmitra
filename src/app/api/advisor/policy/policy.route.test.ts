import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@/lib/advisor/policy/schema';

const m = vi.hoisted(() => ({ findOne: vi.fn(), updateOne: vi.fn(async () => ({})), createIndexes: vi.fn(async () => []) }));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => m }) }));
vi.mock('@/lib/advisor/guard', () => ({ advisorGate: async () => ({ ok: true, userId: 'u1' }) }));

const { GET, PUT } = await import('./route');

const get = () => GET(new Request('http://localhost/api/advisor/policy'));
const put = (query = '') =>
  PUT(new Request(`http://localhost/api/advisor/policy${query}`, { method: 'PUT', body: JSON.stringify(DEFAULT_POLICY) }));

beforeEach(() => {
  m.findOne.mockReset();
  m.updateOne.mockClear();
});

describe('/api/advisor/policy when the saved policy cannot be read', () => {
  it('still reads "none yet" as null and saves it', async () => {
    m.findOne.mockResolvedValue(null);
    expect((await (await get()).json()).data).toEqual({ policy: null });
    expect((await put()).status).toBe(200);
    expect(m.updateOne).toHaveBeenCalledTimes(1);
  });

  it('answers 503 and writes nothing when the database read fails', async () => {
    m.findOne.mockRejectedValue(new Error('mongo down'));
    for (const res of [await get(), await put(), await put('?replace=1')]) {
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain('mongo down');
    }
    expect(m.updateOne).not.toHaveBeenCalled();
  });

  it('answers 409 for a stored policy that no longer validates, and replaces it only when asked to', async () => {
    m.findOne.mockResolvedValue({ userId: 'u1', policy: { horizonYears: 'ten' } });
    expect((await get()).status).toBe(409);
    expect((await put()).status).toBe(409);
    expect(m.updateOne).not.toHaveBeenCalled();
    expect((await put('?replace=1')).status).toBe(200);
    expect(m.updateOne).toHaveBeenCalledTimes(1);
  });

  it('saves over a readable policy as before', async () => {
    m.findOne.mockResolvedValue({ userId: 'u1', policy: DEFAULT_POLICY });
    expect((await put()).status).toBe(200);
  });
});

describe('/api/advisor/policy excluded sector warnings (#987)', () => {
  it('saves an unrecognised name and says it may exclude nothing', async () => {
    m.findOne.mockResolvedValue(null);
    const res = await PUT(
      new Request('http://localhost/api/advisor/policy', {
        method: 'PUT',
        body: JSON.stringify({ ...DEFAULT_POLICY, excludedSectors: ['Financials', 'Banks'] }),
      })
    );
    const { data } = await res.json();
    expect(data.policy.excludedSectors).toEqual(['Financials', 'Banks']);
    expect(data.warnings).toEqual([expect.stringContaining('“Financials”')]);
  });
});
