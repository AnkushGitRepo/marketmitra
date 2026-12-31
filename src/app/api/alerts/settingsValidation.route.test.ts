import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'user_1' }));
vi.mock('@/lib/userSettings', () => ({}));
vi.mock('@/lib/notifications/emailStatus', () => ({}));
vi.mock('@/lib/notifications/store', () => ({}));
vi.mock('@/lib/notifications/channels', () => ({}));
vi.mock('@/lib/crypto', () => ({ isEncKeyConfigured: () => true }));

const { PUT: putEmailAlerts } = await import('../settings/email-alerts/route');
const { PUT: putGuardrails } = await import('../settings/guardrails/route');
const { PUT: putChannels } = await import('../settings/notifications/route');
const { POST: postRead } = await import('../notifications/read/route');

const request = (body: unknown) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });

describe('a refused alert setting answers with one readable line (#661)', () => {
  it.each([
    ['email alerts', putEmailAlerts, { enabled: 'yes' }, /^enabled: /],
    ['guardrails', putGuardrails, { enabled: 'yes' }, /^enabled: /],
    ['channels', putChannels, { telegramChatId: 5 }, /^telegramChatId: /],
    ['mark read', postRead, { id: 5 }, /^Unrecognized key: "id"$/],
  ])('%s', async (_name, handler, body, expected) => {
    const res = await handler(request(body));
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error).toMatch(expected);
    expect(error).not.toContain('[');
  });
});
