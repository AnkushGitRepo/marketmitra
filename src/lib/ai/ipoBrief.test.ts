import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ipo } from '@/lib/dashboard/iposApi';
import type { AiConfig } from './providers';

const retrieveInsightGrounding = vi.fn(async () => ({ passages: [{ source: 'filing', text: 'DRHP risk factor' }] }));
const getOrGenerate = vi.fn();
const getRecentInsight = vi.fn(async (): Promise<unknown> => null);
const generateStructuredBrief = vi.fn(async () => ({ content: '{"items":[]}', model: 'test-model' }));

vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));
vi.mock('@/lib/rag/insightContext', () => ({ retrieveInsightGrounding }));
vi.mock('@/lib/insights', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/insights')>();
  return { ...actual, getOrGenerate, getRecentInsight };
});
vi.mock('./structuredGenerate', () => ({ generateStructuredBrief }));

const { FORCE_COOLDOWN_MS, getOrGenerateIpoBrief } = await import('./ipoBrief');

const SAMPLE_IPO: Ipo = {
  slug: 'acme-ipo',
  name: 'Acme Ltd',
  source_url: null,
  category: 'mainboard',
  price: 100,
  gmp: 12,
  gmp_low: null,
  gmp_high: null,
  gmp_updated_at: null,
  ipo_size_cr: 500,
  lot_size: 150,
  rating: null,
  status: 'open',
  subscription_times: 3.4,
  gmp_pct: 12,
  anchor: true,
  open_date: '2026-12-24',
  close_date: '2026-12-27',
  allotment_date: null,
  listing_date: '2026-12-30',
  sub_qib: 1.5,
  sub_nii: 2.0,
  sub_retail: 4.2,
  sub_snii: 2.1,
  sub_bnii: 1.8,
  sub_as_of: '2026-12-27T10:00:00Z',
  source_tier: 'test',
  fetched_at: '2026-12-27T10:00:00Z',
};

const AI_CONFIG = { provider: 'gemini', apiKey: 'test-key', model: 'gemini-2.5-flash' } as unknown as AiConfig;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getOrGenerateIpoBrief (#698)', () => {
  it('does not retrieve grounding on a cache hit', async () => {
    getOrGenerate.mockResolvedValueOnce({
      ok: true,
      cached: true,
      insight: { content: '{"items":[]}', model: 'test-model', generatedAt: new Date('2026-12-27T00:00:00Z') },
    });

    const out = await getOrGenerateIpoBrief({ ipo: SAMPLE_IPO, aiConfig: AI_CONFIG, mode: 'guarded', userId: null });

    expect(out.ok).toBe(true);
    expect(retrieveInsightGrounding).not.toHaveBeenCalled();
    expect(generateStructuredBrief).not.toHaveBeenCalled();
  });

  it('retrieves grounding only inside generate() on a cache miss', async () => {
    getOrGenerate.mockImplementationOnce(async (args: { generate: () => Promise<unknown> }) => {
      expect(retrieveInsightGrounding).not.toHaveBeenCalled();
      const generated = await args.generate();
      return { ok: true, cached: false, insight: generated };
    });

    const out = await getOrGenerateIpoBrief({ ipo: SAMPLE_IPO, aiConfig: AI_CONFIG, mode: 'guarded', userId: null });

    expect(out.ok).toBe(true);
    expect(retrieveInsightGrounding).toHaveBeenCalledTimes(1);
    expect(generateStructuredBrief).toHaveBeenCalledTimes(1);
  });
});

describe('one generation at a time per brief (#698)', () => {
  const insight = { content: '{"items":[]}', model: 'test-model', generatedAt: new Date('2026-12-27T00:00:00Z') };
  const args = { ipo: SAMPLE_IPO, aiConfig: AI_CONFIG, mode: 'guarded' as const, userId: null };

  const held = () => {
    let release: (value: unknown) => void = () => {};
    getOrGenerate.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    return (value: unknown) => release(value);
  };

  it('makes a second caller wait for the first and share its brief', async () => {
    const release = held();
    const first = getOrGenerateIpoBrief(args);
    const second = getOrGenerateIpoBrief(args);
    release({ ok: true, cached: false, insight });

    expect(await first).toMatchObject({ ok: true, cached: false });
    expect(await second).toMatchObject({ ok: true, cached: true, insight });
    expect(getOrGenerate).toHaveBeenCalledTimes(1);
  });

  it("lets the second caller try with its own key when the first one fails", async () => {
    const release = held();
    getOrGenerate.mockResolvedValueOnce({ ok: true, cached: false, insight });
    const first = getOrGenerateIpoBrief(args);
    const second = getOrGenerateIpoBrief(args);
    release({ ok: false, error: 'bad key' });

    expect(await first).toMatchObject({ ok: false });
    expect(await second).toMatchObject({ ok: true });
    expect(getOrGenerate).toHaveBeenCalledTimes(2);
  });

  it('never shares across viewers, or a cached read with a forced refresh, and forgets a finished call', async () => {
    getOrGenerate.mockResolvedValue({ ok: true, cached: false, insight });
    await Promise.all([
      getOrGenerateIpoBrief({ ...args, mode: 'unrestricted', userId: 'a' }),
      getOrGenerateIpoBrief({ ...args, mode: 'unrestricted', userId: 'b' }),
      getOrGenerateIpoBrief(args),
      getOrGenerateIpoBrief({ ...args, force: true }),
    ]);
    await getOrGenerateIpoBrief(args);
    expect(getOrGenerate).toHaveBeenCalledTimes(5);
    getOrGenerate.mockReset();
  });

  it('reuses a brief written within the 1-hour cooldown even when force is true', async () => {
    getRecentInsight.mockResolvedValueOnce(insight);
    const out = await getOrGenerateIpoBrief({ ...args, force: true });
    expect(out).toMatchObject({ ok: true, cached: true, insight });
    expect(getRecentInsight).toHaveBeenCalledWith('ipo', SAMPLE_IPO.slug, null, FORCE_COOLDOWN_MS);
    expect(FORCE_COOLDOWN_MS).toBe(60 * 60 * 1000);
    expect(getOrGenerate).not.toHaveBeenCalled();
  });
});
