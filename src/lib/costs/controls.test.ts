import { beforeEach, describe, expect, it, vi } from 'vitest';

let stored: unknown = null;
const updateOne = vi.fn(async (_filter: unknown, update: { $set: Record<string, unknown> }) => {
  const doc = (stored ?? {}) as Record<string, Record<string, unknown>>;
  for (const [path, value] of Object.entries(update.$set)) {
    const [group, name] = path.split('.');
    if (name) doc[group] = { ...(doc[group] ?? {}), [name]: value };
    else (doc as Record<string, unknown>)[group] = value;
  }
  stored = doc;
});
vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: () => ({ findOne: async () => stored, updateOne }),
  }),
}));

const { updateControls, getControls, DEFAULT_CONTROLS } = await import('./controls');

beforeEach(() => {
  stored = null;
  updateOne.mockClear();
});

describe('updateControls', () => {
  it('writes only the patched fields as dotted paths', async () => {
    await updateControls({ stopped: { operatorAi: true } });
    const set = updateOne.mock.calls[0][1].$set;
    expect(Object.keys(set).sort()).toEqual(['stopped.operatorAi', 'updatedAt']);
    expect(set['stopped.operatorAi']).toBe(true);
  });

  it('keeps an earlier switch when a second patch touches another field', async () => {
    await updateControls({ stopped: { operatorAi: true } });
    const next = await updateControls({ rates: { inputPerMillion: 10 } });
    expect(next.stopped.operatorAi).toBe(true);
    expect(next.rates.inputPerMillion).toBe(10);
  });

  it('can still save when the stored document no longer parses', async () => {
    stored = { stopped: { operatorAi: 'maybe' } };
    await expect(getControls()).rejects.toThrow();
    const next = await updateControls({ stopped: { operatorAi: false } });
    expect(next).toEqual(expect.objectContaining({ limits: DEFAULT_CONTROLS.limits }));
  });
});
