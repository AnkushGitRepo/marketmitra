import { beforeEach, describe, expect, it, vi } from 'vitest';

const indexCorpus = vi.fn(async () => ({ indexed: 0, pruned: 0 }));
const ensureChunksIndexes = vi.fn(async () => ({ ok: true }));
const pausedJob = vi.fn(async () => null);
const logEvent = vi.fn(async () => undefined);

vi.mock('@/lib/rag/indexer', () => ({ indexCorpus }));
vi.mock('@/lib/rag/chunks', () => ({ ensureChunksIndexes }));
vi.mock('@/lib/costs/pausedJob', () => ({ pausedJob }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));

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
    expect(indexCorpus).toHaveBeenCalledWith({ newsLimit: 500 });
  });

  it('floors positive decimal values and ignores values below 1', async () => {
    await POST(
      new Request('http://localhost/api/cron/index-corpus?newsLimit=42.8', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(indexCorpus).toHaveBeenLastCalledWith({ newsLimit: 42 });

    await POST(
      new Request('http://localhost/api/cron/index-corpus?newsLimit=0', {
        method: 'POST',
        headers: { authorization: 'Bearer top-secret' },
      })
    );
    expect(indexCorpus).toHaveBeenLastCalledWith({ newsLimit: undefined });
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
