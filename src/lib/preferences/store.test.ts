import { beforeEach, describe, expect, it, vi } from 'vitest';

const updateOne = vi.fn();
const findOne = vi.fn();
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ updateOne, findOne }) }) }));

const { updatePreferences } = await import('./store');
const { DEFAULT_PREFERENCES } = await import('./schema');

beforeEach(() => {
  vi.clearAllMocks();
  updateOne.mockResolvedValue({});
  findOne.mockResolvedValue({ prefs: { chat: { sendOnEnter: false } } });
});

describe('updatePreferences', () => {
  it('writes only the patched fields, so two quick patches cannot overwrite each other', async () => {
    await updatePreferences('u1', { chat: { sendOnEnter: false }, display: { hideValuesByDefault: true } } as never);
    const [, update, opts] = updateOne.mock.calls[0];
    expect(Object.keys(update.$set).sort()).toEqual(['prefs.chat.sendOnEnter', 'prefs.display.hideValuesByDefault', 'updatedAt'].sort());
    expect(update.$set['prefs.display.hideValuesByDefault']).toBe(true);
    expect(opts).toEqual({ upsert: true });
  });

  it('does not read before writing, so a failed read cannot replace stored preferences with defaults', async () => {
    findOne.mockRejectedValueOnce(new Error('db down'));
    await updatePreferences('u1', { chat: { sendOnEnter: false } } as never);
    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(updateOne.mock.calls[0][1].$set).not.toHaveProperty('prefs');
  });

  it('returns the stored preferences after the write', async () => {
    const out = await updatePreferences('u1', { chat: { sendOnEnter: false } } as never);
    expect(out.chat.sendOnEnter).toBe(false);
    expect(out.display).toEqual(DEFAULT_PREFERENCES.display);
  });

  it('answers the merged patch when the read-back fails', async () => {
    findOne.mockRejectedValueOnce(new Error('db down'));
    const out = await updatePreferences('u1', { chat: { sendOnEnter: false } } as never);
    expect(out.chat.sendOnEnter).toBe(false);
  });
});
