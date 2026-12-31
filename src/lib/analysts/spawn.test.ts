import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ readPreferences: vi.fn(), ensureAnalystIndexes: vi.fn(), forgetRemoval: vi.fn(), spawnAnalyst: vi.fn() }));
vi.mock('@/lib/preferences/store', () => ({ readPreferences: h.readPreferences }));
vi.mock('./store', () => ({ ensureAnalystIndexes: h.ensureAnalystIndexes, forgetRemoval: h.forgetRemoval, spawnAnalyst: h.spawnAnalyst }));

const { autoSpawnForHolding } = await import('./spawn');

beforeEach(() => {
  vi.clearAllMocks();
  h.ensureAnalystIndexes.mockResolvedValue(undefined);
});

describe('autoSpawnForHolding', () => {
  it('clears an earlier removal even with automatic analysts off, so turning them on later covers the new holding', async () => {
    h.readPreferences.mockResolvedValue({ agents: { auto: false } });
    await autoSpawnForHolding('u1', 'ACC');
    expect(h.forgetRemoval).toHaveBeenCalledWith('u1', 'ACC');
    expect(h.spawnAnalyst).not.toHaveBeenCalled();
  });

  it('spawns when they are on', async () => {
    h.readPreferences.mockResolvedValue({ agents: { auto: true } });
    await autoSpawnForHolding('u1', 'ACC');
    expect(h.spawnAnalyst).toHaveBeenCalledWith('u1', 'ACC', 'holding');
  });
});
