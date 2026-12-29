import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteTooLongError } from '@/lib/notes/userNotes';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  updateNote: vi.fn(),
  deleteNote: vi.fn(),
  syncUserNote: vi.fn(async () => true),
  removeUserNote: vi.fn(async () => true),
  createNote: vi.fn(),
  after: vi.fn<(task: () => unknown) => void>(),
}));

vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: h.after }));

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/notes/userNotes', async (orig) => ({ ...(await orig<typeof import('@/lib/notes/userNotes')>()), createNote: h.createNote, updateNote: h.updateNote, deleteNote: h.deleteNote }));
vi.mock('@/lib/rag/userSync', () => ({ syncUserNote: h.syncUserNote, removeUserNote: h.removeUserNote }));
vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));

import { POST } from '../route';
import { DELETE, PATCH } from './route';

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

describe('indexing a note after the response (#744)', () => {
  const params = { params: Promise.resolve({ id: 'abc' }) };
  const scheduled = async () => {
    for (const [task] of h.after.mock.calls) await task();
  };

  it('schedules the sync of a new note with after(), so the platform cannot freeze it', async () => {
    h.createNote.mockResolvedValueOnce({ id: 'n1' });
    const res = await POST(new Request('http://localhost/api/notes', { method: 'POST', body: JSON.stringify({ title: 't', body: 'b' }) }));
    expect(res.status).toBe(201);
    expect(h.after).toHaveBeenCalledTimes(1);
    await scheduled();
    expect(h.syncUserNote).toHaveBeenCalledWith('u1', { id: 'n1' });
  });

  it('schedules the sync of an edited note with after()', async () => {
    h.updateNote.mockResolvedValueOnce({ id: 'abc' });
    await patch({ title: 't', body: 'b' });
    expect(h.after).toHaveBeenCalledTimes(1);
    await scheduled();
    expect(h.syncUserNote).toHaveBeenCalledWith('u1', { id: 'abc' });
  });

  it('schedules the removal of a deleted note’s chunks with after()', async () => {
    h.deleteNote.mockResolvedValueOnce(true);
    expect((await DELETE(new Request('http://localhost/api/notes/abc', { method: 'DELETE' }), params)).status).toBe(200);
    expect(h.after).toHaveBeenCalledTimes(1);
    await scheduled();
    expect(h.removeUserNote).toHaveBeenCalledWith('abc');
  });
});
