import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ logEvent: vi.fn(async () => undefined) }));
vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/rateLimit', () => ({ withRateLimit: (fn: unknown) => fn }));
vi.mock('@/lib/preferences/store', () => ({ getPreferences: async () => null }));
vi.mock('@/lib/ai/decision/use', () => ({ refineTaskIntent: async () => 'quick_lookup', checkReplyForAdvice: vi.fn() }));
vi.mock('@/lib/ai/modelRouter', () => ({
  classifyTaskIntent: () => 'quick_lookup',
  resolveModelCandidates: async () => Promise.reject(new TypeError('db down')),
  candidateToAiConfig: vi.fn(),
  createFailoverUIMessageStream: vi.fn(),
}));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: h.logEvent }));

import { POST } from './route';

describe('POST /api/ai/chat', () => {
  it('logs a failed key lookup and does not ask for a key (#753)', async () => {
    const res = await POST(
      new Request('http://localhost/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }),
      })
    );
    expect(res.status).toBe(503);
    expect((await res.json()).error).not.toBe('no_ai_key');
    expect(h.logEvent).toHaveBeenCalledWith({ level: 'error', source: 'api:ai/chat', message: 'Model lookup failed: TypeError: db down' });
  });
});
