import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  getConversation: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  store: {
    upsert: vi.fn(),
    listByConversation: vi.fn(),
    deleteByConversation: vi.fn(),
  },
}));

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/mitra-chat/conversations', () => ({ getConversation: h.getConversation }));
vi.mock('@/lib/mitra-harness/feedbackStore', () => ({ liveFeedbackStore: h.store }));

import { GET, POST } from './route';

const req = (body: unknown) =>
  new Request('http://localhost/api/mitra/conversations/c1/feedback', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const ctx = (id = 'c1') => ({ params: Promise.resolve({ id }) });

const sample = {
  id: 'f1',
  conversationId: 'c1',
  messageId: 'm1',
  rating: 'down' as const,
  tags: ['wrong_data'] as const,
  note: null,
  updatedAt: new Date('2026-12-08T10:00:00Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getCurrentUserId.mockResolvedValue('u1');
  h.getConversation.mockResolvedValue({ id: 'c1', title: 'Chat' });
  h.store.upsert.mockResolvedValue(sample);
  h.store.listByConversation.mockResolvedValue([sample]);
});

describe('/api/mitra/conversations/[id]/feedback', () => {
  it('returns 401 when unauthenticated', async () => {
    h.getCurrentUserId.mockResolvedValue(null);
    expect((await GET(new Request('http://localhost/x'), ctx())).status).toBe(401);
    expect((await POST(req({ messageId: 'm1', rating: 'up' }), ctx())).status).toBe(401);
  });

  it('returns 404 when the conversation does not belong to the caller', async () => {
    h.getConversation.mockResolvedValue(null);
    expect((await GET(new Request('http://localhost/x'), ctx('other'))).status).toBe(404);
    expect((await POST(req({ messageId: 'm1', rating: 'up' }), ctx('other'))).status).toBe(404);
    expect(h.store.upsert).not.toHaveBeenCalled();
  });

  it('validates payloads with 422 and upserts valid feedback', async () => {
    expect((await POST(req({ messageId: '', rating: 'up' }), ctx())).status).toBe(422);
    expect(h.store.upsert).not.toHaveBeenCalled();

    const res = await POST(req({ messageId: 'm1', rating: 'down', tags: ['wrong_data'] }), ctx());
    expect(res.status).toBe(200);
    expect(h.store.upsert).toHaveBeenCalledWith('u1', 'c1', {
      messageId: 'm1',
      rating: 'down',
      tags: ['wrong_data'],
      note: null,
    });
    expect((await res.json()).data.id).toBe('f1');
  });

  it('lists feedback for an owned conversation', async () => {
    const res = await GET(new Request('http://localhost/x'), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveLength(1);
    expect(h.store.listByConversation).toHaveBeenCalledWith('u1', 'c1');
  });
});
