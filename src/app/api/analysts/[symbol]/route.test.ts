import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { initiated: 'initiated' as string, builds: 0, note: null as string | null, userId: 'u1' as string | null, hasKey: true as boolean | null, criteria: [{ id: 'roce' }] as Array<{ id: string }> | null, calls: [] as unknown[], held: false, released: 0, memoryFails: false, analyst: { symbol: 'ACC', dossier: {} } as { symbol: string; dossier: object | null; status?: string } | null };

vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: async () => {
  if (state.hasKey === null) throw new Error('db');
  return state.hasKey ? {} : null;
} }));
vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (h: unknown) => h }));
vi.mock('@/lib/analysts/inFlight', () => ({ tryClaimAnalyst: async () => (state.held ? null : async () => void state.released++) }));
vi.mock('@/lib/analysts/deps', () => ({ realDeps: () => ({}) }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: async () => undefined }));
vi.mock('@/lib/analysts/engine', () => ({ initiate: async () => (state.builds++, state.initiated) }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => state.userId }));
vi.mock('@/lib/analysts/store', () => ({
  deleteAnalyst: async () => true,
  getAnalyst: async () => (state.analyst ? { ...state.analyst, statusNote: state.note } : null),
  listJournal: async () => [],
  getMemory: async () => null,
  setStatus: async () => true,
  updateMemory: async (_u: string, _s: string, change: (m: object) => object) => {
    if (state.memoryFails) throw new Error('kept changing');
    const before = { facts: [], openQuestions: [], deltas: [], updatedAt: null };
    return { before, after: change(before) };
  },
  updateCriterion: async (...args: unknown[]) => (state.calls.push(args), state.criteria),
}));

const { GET, PATCH, POST } = await import('./route');
const post = (body: unknown) => (POST as (r: Request, c: { params: Promise<{ symbol: string }> }) => Promise<Response>)(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ symbol: 'acc' }) });
const patch = (body: unknown) => PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ symbol: 'acc' }) });

beforeEach(() => {
  state.held = false;
  state.memoryFails = false;
  state.released = 0;
  state.userId = 'u1';
  state.criteria = [{ id: 'roce' }];
  state.calls = [];
  state.analyst = { symbol: 'ACC', dossier: {} };
  state.initiated = 'initiated';
  state.builds = 0;
  state.note = null;
  state.hasKey = true;
});

describe('GET /api/analysts/[symbol] - no AI key', () => {
  const noteOf = async () => ((await (await GET(new Request('http://x'), { params: Promise.resolve({ symbol: 'acc' }) })).json()) as { data: { statusNote: string | null } }).data.statusNote;
  it('says nothing is watching a waiting stock, instead of leaving it to look as if it is being built', async () => {
    state.analyst = { symbol: 'ACC', dossier: null, status: 'initializing' };
    state.hasKey = false;
    expect(await noteOf()).toMatch(/nothing is watching this stock/);
    state.hasKey = true;
    expect(await noteOf()).toBeNull();
  });
  it('keeps the stored missing-key note when the key lookup fails', async () => {
    state.analyst = { symbol: 'ACC', dossier: null, status: 'initializing' };
    state.note = 'Waiting for an AI key. Add one in Settings.';
    state.hasKey = null;
    expect(await noteOf()).toBe('Waiting for an AI key. Add one in Settings.');
  });
});

describe('PATCH /api/analysts/[symbol] - thesis criteria', () => {
  it('needs a session', async () => {
    state.userId = null;
    expect((await patch({ criterion: { id: 'roce', action: 'disable' } })).status).toBe(401);
  });
  it('switches a criterion and returns the new list', async () => {
    const res = await patch({ criterion: { id: 'roce', action: 'disable' } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { criteria: unknown[] } }).data.criteria).toEqual([{ id: 'roce' }]);
    expect(state.calls).toEqual([['u1', 'acc', 'roce', 'disable']]);
  });
  it('404s for a criterion that does not exist, and rejects unknown metrics and actions', async () => {
    state.criteria = null;
    expect((await patch({ criterion: { id: 'roce', action: 'remove' } })).status).toBe(404);
    expect((await patch({ criterion: { id: 'sharePrice', action: 'remove' } })).status).toBe(422);
    expect((await patch({ criterion: { id: 'roce', action: 'explode' } })).status).toBe(422);
  });
  it('still pauses and resumes', async () => {
    expect((await patch({ status: 'paused' })).status).toBe(200);
    expect(state.calls).toEqual([]);
  });
});

describe('PATCH /api/analysts/[symbol] - memory', () => {
  it('applies the edit and returns the new memory, or a plain message when it could not be saved', async () => {
    const ok = await patch({ memory: { action: 'add', text: 'A fact' } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { data: { memory: { facts: Array<{ fact: string }> } } }).data.memory.facts[0].fact).toBe('A fact');
    state.memoryFails = true;
    const failed = await patch({ memory: { action: 'add', text: 'A fact' } });
    expect(failed.status).toBe(500);
    expect(((await failed.json()) as { error: string }).error).toBe('Could not save that change. Try again.');
  });
});

describe('POST /api/analysts/[symbol] - Analyze now and Retry', () => {
  beforeEach(() => {
    state.analyst = { symbol: 'ACC', dossier: null };
  });
  it('needs a session and the analyze action', async () => {
    state.userId = null;
    expect((await post({ action: 'analyze' })).status).toBe(401);
    state.userId = 'u1';
    expect((await post({ action: 'explode' })).status).toBe(422);
    expect(state.builds).toBe(0);
  });
  it('builds the dossier now', async () => {
    const res = await post({ action: 'analyze' });
    expect(res.status).toBe(200);
    expect(state.builds).toBe(1);
  });
  it('builds a paused analyst when the user asks for that dossier', async () => {
    state.analyst = { symbol: 'ACC', dossier: null, status: 'paused' };
    const res = await post({ action: 'analyze' });
    expect(res.status).toBe(200);
    expect(state.builds).toBe(1);
  });
  it('does not start a second build while one is already running', async () => {
    state.held = true;
    const res = await post({ action: 'analyze' });
    expect(res.status).toBe(409);
    expect(state.builds).toBe(0);
  });
  it('refuses to rebuild a finished dossier and does not build an unknown stock', async () => {
    state.analyst = { symbol: 'ACC', dossier: {} };
    expect((await post({ action: 'analyze' })).status).toBe(409);
    state.analyst = null;
    expect((await post({ action: 'analyze' })).status).toBe(404);
    expect(state.builds).toBe(0);
  });
  it('says plainly when the daily budget is spent, the key is missing, or the build failed (with its reason)', async () => {
    state.initiated = 'deferred';
    const spent = await post({ action: 'analyze' });
    expect(spent.status).toBe(409);
    expect(((await spent.json()) as { error: string }).error).toMatch(/budget/i);
    state.initiated = 'needs_key';
    expect((await post({ action: 'analyze' })).status).toBe(400);
    state.initiated = 'error';
    state.note = 'The AI provider returned an error: quota';
    const failed = await post({ action: 'analyze' });
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as { error: string }).error).toBe('The AI provider returned an error: quota');
  });
});
