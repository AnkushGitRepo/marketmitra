import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const indexCorpus = vi.fn(async () => ({ indexed: 0, pruned: 0 }));
const ensureChunksIndexes = vi.fn(async () => ({ ok: true }));
const pausedJob = vi.fn(async () => null);
const logEvent = vi.fn(async () => undefined);

vi.mock('@/lib/rag/indexer', () => ({ indexCorpus }));
vi.mock('@/lib/rag/chunks', () => ({ ensureChunksIndexes }));
vi.mock('@/lib/costs/pausedJob', () => ({ pausedJob }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne: async () => null }) }) }));

const { POST } = await import('./route');

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', 'top-secret');
});

describe('cron/index-corpus newsLimit clamping (#703)', () => {
  it('clamps overly large newsLimit values to 500', async () => {
    const res = await POST(
      new Request('http://localhost/api/cron/index-corpus?newsLimit=99999', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(res.status).toBe(200);
    expect(indexCorpus).toHaveBeenCalledWith({ newsLimit: 500, maxFilings: 0 });
  });

  it('floors positive decimal values and ignores values below 1', async () => {
    await POST(
      new Request('http://localhost/api/cron/index-corpus?newsLimit=42.8', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(indexCorpus).toHaveBeenLastCalledWith({ newsLimit: 42, maxFilings: 0 });

    await POST(
      new Request('http://localhost/api/cron/index-corpus?newsLimit=0', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(indexCorpus).toHaveBeenLastCalledWith({ newsLimit: undefined, maxFilings: 0 });
  });

  it('re-enables filing text extraction only when ENABLE_FILING_TEXT_EXTRACTION=1 (#1008)', async () => {
    vi.stubEnv('ENABLE_FILING_TEXT_EXTRACTION', '1');
    await POST(new Request('http://localhost/api/cron/index-corpus', { method: 'POST', headers: { authorization: 'Bearer top-secret' } }));
    expect(indexCorpus).toHaveBeenLastCalledWith({ newsLimit: undefined, maxFilings: undefined });
    vi.unstubAllEnvs();
    vi.stubEnv('CRON_SECRET', 'top-secret');
  });
});

describe('cron run record (#733)', () => {
  it('waits for the event write before answering, so a frozen function cannot drop it', async () => {
    let written = false;
    logEvent.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      written = true;
      return undefined;
    });
    await POST(new Request('http://localhost/api/cron/index-corpus', { method: 'POST', headers: { authorization: 'Bearer top-secret' } }));
    expect(written).toBe(true);
  });
});

describe('cron run history (#998)', () => {
  const run = () => POST(new Request('http://localhost/api/cron/index-corpus', { method: 'POST', headers: { authorization: 'Bearer top-secret' } }));

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('indexes but logs nothing, success or failure, from a local build in hosted mode', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
    vi.stubEnv('VERCEL_ENV', undefined);
    expect((await run()).status).toBe(200);
    indexCorpus.mockRejectedValueOnce(new Error('boom'));
    expect((await run()).status).toBe(500);
    expect(indexCorpus).toHaveBeenCalledTimes(2);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('logs from the Vercel production deployment', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
    vi.stubEnv('VERCEL_ENV', 'production');
    await run();
    expect(logEvent).toHaveBeenCalledTimes(1);
  });
});
