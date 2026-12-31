import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn<() => Promise<string | null>>();
const listNotes = vi.fn(async (...args: unknown[]) => (void args, [{ id: 'n1' }]));
const createNote = vi.fn<(userId: string, input: unknown) => Promise<{ id: string } | null>>();
vi.mock('next/server', async (actual) => ({ ...(await actual<typeof import('next/server')>()), after: vi.fn() }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/notes/userNotes', () => ({ listNotes, createNote }));
vi.mock('@/lib/rag/userSync', () => ({ syncUserNote: vi.fn() }));

const { GET, POST } = await import('./route');

const get = (query = '') => GET(new Request(`http://localhost/api/notes${query}`));
const post = (body: unknown) => POST(new Request('http://localhost/api/notes', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
  createNote.mockResolvedValue({ id: 'n1' });
});

describe('GET /api/notes', () => {
  it('needs a session', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(listNotes).not.toHaveBeenCalled();
  });
  it('lists every note of the caller, or those for a symbol and source (#745)', async () => {
    await get();
    expect(listNotes).toHaveBeenLastCalledWith('u1', {});
    await get('?symbol=TCS&source=manual');
    expect(listNotes).toHaveBeenLastCalledWith('u1', { symbol: 'TCS', source: 'manual' });
  });
  it('refuses a filter it does not know', async () => {
    expect((await get('?source=other')).status).toBe(422);
    expect((await get(`?symbol=${'A'.repeat(31)}`)).status).toBe(422);
    expect(listNotes).not.toHaveBeenCalled();
  });
});

describe('POST /api/notes', () => {
  it('creates a note for the caller', async () => {
    const res = await post({ title: 'T', body: 'B' });
    expect(res.status).toBe(201);
    expect(createNote).toHaveBeenCalledWith('u1', { title: 'T', body: 'B' });
  });
  it('needs a session, a title and a body, and says when the note limit is reached', async () => {
    expect((await post({ title: 'T' })).status).toBe(422);
    createNote.mockResolvedValue(null);
    expect((await post({ title: 'T', body: 'B' })).status).toBe(409);
    getCurrentUserId.mockResolvedValue(null);
    expect((await post({ title: 'T', body: 'B' })).status).toBe(401);
  });
});
