import { describe, expect, it, vi } from 'vitest';
import type { EngineDeps } from './engine';
import { withSweepCache } from './sweepCache';

const bundle = { raw: {} } as never;

const deps = (loadData: EngineDeps['loadData'], loadDocuments: EngineDeps['loadDocuments'] = async () => []) => ({ loadData, loadDocuments }) as EngineDeps;

describe('withSweepCache', () => {
  it('reads a stock once however many users hold it', async () => {
    const loadData = vi.fn(async () => bundle);
    const loadDocuments = vi.fn(async () => [{ title: 't', url: 'u' }]);
    const cached = withSweepCache(deps(loadData, loadDocuments));
    await Promise.all([cached.loadData('ACC'), cached.loadData('ACC'), cached.loadData('TCS')]);
    await cached.loadDocuments('ACC');
    await cached.loadDocuments('ACC');
    expect(loadData).toHaveBeenCalledTimes(2);
    expect(loadDocuments).toHaveBeenCalledTimes(1);
  });
  it('tries again after a read that failed or found nothing', async () => {
    const loadData = vi.fn<EngineDeps['loadData']>().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(null).mockResolvedValue(bundle);
    const loadDocuments = vi.fn<EngineDeps['loadDocuments']>().mockResolvedValueOnce([]).mockResolvedValue([{ title: 't', url: 'u' }]);
    const cached = withSweepCache(deps(loadData, loadDocuments));
    await expect(cached.loadData('ACC')).rejects.toThrow('down');
    expect(await cached.loadData('ACC')).toBeNull();
    expect(await cached.loadData('ACC')).toBe(bundle);
    expect(await cached.loadDocuments('ACC')).toEqual([]);
    expect(await cached.loadDocuments('ACC')).toHaveLength(1);
  });
});
