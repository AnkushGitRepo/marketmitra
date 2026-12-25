import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteTooLongError } from '@/lib/notes/userNotes';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  syncUserNote: vi.fn(async () => true),
  removeUserNote: vi.fn(async () => true),
}));

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/notes/userNotes', async (orig) => ({ ...(await orig<typeof import('@/lib/notes/userNotes')>()), updateNote: h.updateNote, deleteNote: h.deleteNote }));
vi.mock('@/lib/rag/userSync', () => ({ syncUserNote: h.syncUserNote, removeUserNote: h.removeUserNote }));
vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));

import { PATCH } from './route';

const patch = (body: unknown) =>
  PATCH(new Request('http://localhost/api/notes/abc', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'abc' }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.getCurrentUserId.mockResolvedValue('u1');
});

describe('PATCH /api/notes/[id]', () => {
  it('answers 401 without a session', async () => {
    h.getCurrentUserId.mockResolvedValue(null);
    expect((await patch({ title: 't', body: 'b' })).status).toBe(401);
  });

  it('answers 422 instead of silently cutting a body past the note limit', async () => {
    h.updateNote.mockRejectedValueOnce(new NoteTooLongError(4000));
    const res = await patch({ title: 't', body: 'b' });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/4,000/);
  });

  it('answers 404 for a note that is not the caller’s', async () => {
    h.updateNote.mockResolvedValueOnce(null);
    expect((await patch({ title: 't', body: 'b' })).status).toBe(404);
  });
});
