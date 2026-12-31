import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getPreferences: vi.fn(), runDispatch: vi.fn(), users: vi.fn(), logEvent: vi.fn(async () => undefined) }));

vi.mock('@/lib/preferences/store', () => ({ getPreferences: h.getPreferences }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: h.logEvent }));
vi.mock('@/lib/analysts/dispatchRun', () => ({ runDispatch: h.runDispatch }));
vi.mock('@/lib/analysts/dispatchStore', () => ({ ensureDispatchIndexes: async () => undefined }));
vi.mock('@/lib/analysts/store', () => ({ listUsersWithActiveAnalysts: h.users }));

import { runAnalystDispatch } from './dispatchJob';

beforeEach(() => {
  vi.clearAllMocks();
  h.users.mockResolvedValue(['u1', 'u2']);
  h.getPreferences.mockResolvedValue({ agents: { auto: true } });
  h.runDispatch.mockResolvedValue({ kind: 'sent', report: { email: 'sent', detail: null } });
});

describe('runAnalystDispatch', () => {
  it('counts what each user got, and one failure does not stop the others', async () => {
    h.runDispatch.mockRejectedValueOnce(new Error('boom'));
    expect(await runAnalystDispatch()).toEqual({ ok: true, data: { users: 2, sent: 1, nothing: 0, already: 0, skippedOff: 0, errors: 1 } });
  });
  it('sends nothing to a user with automatic analysts off', async () => {
    h.getPreferences.mockResolvedValue({ agents: { auto: false } });
    await runAnalystDispatch();
    expect(h.runDispatch).not.toHaveBeenCalled();
  });
  it('treats an unreadable preference as off, so a database error never emails a user who opted out (#748)', async () => {
    h.getPreferences.mockRejectedValue(new Error('db down'));
    const out = await runAnalystDispatch();
    expect(h.runDispatch).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, data: { skippedOff: 2 } });
  });
  it('reports a run that could not list its users', async () => {
    h.users.mockRejectedValue(new Error('db down'));
    expect(await runAnalystDispatch()).toEqual({ ok: false });
  });
});
