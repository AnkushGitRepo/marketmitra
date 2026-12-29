import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  listConversations: vi.fn(),
  deleteConversation: vi.fn(),
  removeFiles: vi.fn(),
  removeFeedback: vi.fn(),
  removeLedger: vi.fn(),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/mitra-chat/conversations', () => ({
  listConversations: h.listConversations,
  deleteConversation: h.deleteConversation,
}));
vi.mock('@/lib/mitra-chat/gridFsFileStore', () => ({ getFileStore: () => ({ removeByConversation: h.removeFiles }) }));
vi.mock('@/lib/mitra-harness/feedbackStore', () => ({ liveFeedbackStore: { deleteByConversation: h.removeFeedback } }));
vi.mock('@/lib/mitra-harness/ledgerStore', () => ({ liveTurnLedgerStore: { deleteByConversation: h.removeLedger } }));

import { DELETE as deleteOne } from './[id]/route';
import { DELETE as deleteAll } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  h.listConversations.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);
  h.deleteConversation.mockResolvedValue(true);
  h.removeFiles.mockResolvedValue(0);
  h.removeFeedback.mockResolvedValue(0);
  h.removeLedger.mockResolvedValue(0);
});

const one = () => deleteOne(new Request('http://localhost/x'), { params: Promise.resolve({ id: 'c1' }) });

describe('deleting chats removes what hangs off them (#753)', () => {
  it('one chat: feedback and ledger rows go too', async () => {
    expect((await one()).status).toBe(200);
    expect(h.removeFeedback).toHaveBeenCalledWith('u1', 'c1');
    expect(h.removeLedger).toHaveBeenCalledWith('u1', 'c1');
  });

  it('all chats: feedback and ledger rows of each go too', async () => {
    expect((await deleteAll()).status).toBe(200);
    for (const id of ['c1', 'c2']) {
      expect(h.removeFeedback).toHaveBeenCalledWith('u1', id);
      expect(h.removeLedger).toHaveBeenCalledWith('u1', id);
    }
  });

  it('a failed cleanup does not fail the delete', async () => {
    h.removeLedger.mockRejectedValue(new Error('db down'));
    expect((await one()).status).toBe(200);
    expect((await deleteAll()).status).toBe(200);
  });

  it('removes nothing for a chat that is not the caller’s', async () => {
    h.deleteConversation.mockResolvedValue(false);
    expect((await one()).status).toBe(404);
    expect(h.removeLedger).not.toHaveBeenCalled();
  });
});
