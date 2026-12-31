import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendHtmlEmail, lookupClerkRecipient, checkRateLimit, logEvent } = vi.hoisted(() => ({
  sendHtmlEmail: vi.fn(),
  lookupClerkRecipient: vi.fn(),
  checkRateLimit: vi.fn(),
  logEvent: vi.fn(),
}));
vi.mock('@/lib/email/send', () => ({ sendHtmlEmail, maskEmail: () => 'a***@example.com' }));
vi.mock('@/lib/email/recipient', () => ({ lookupClerkRecipient }));
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));

import { accountMailer } from './mailer';

const to = { email: 'a@example.com', name: 'A' };

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue({ ok: true });
  sendHtmlEmail.mockResolvedValue({ ok: true, id: '1' });
  logEvent.mockResolvedValue(undefined);
});

describe('accountMailer', () => {
  it('answers null when the address cannot be read', async () => {
    lookupClerkRecipient.mockRejectedValue(new Error('clerk down'));
    expect(await accountMailer.recipient('u1')).toBeNull();
  });

  it('sends through the shared sender, which holds the kill switch', async () => {
    expect(await accountMailer.send('u1', to, { kind: 'deleted' })).toBe(true);
    expect(sendHtmlEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'a@example.com' }));
  });

  it('logs a refused send without the address or the user id', async () => {
    sendHtmlEmail.mockResolvedValue({ ok: false, error: 'Email sending is stopped by its kill switch.' });
    expect(await accountMailer.send('u1', to, { kind: 'deleted' })).toBe(false);
    const entry = JSON.stringify(logEvent.mock.calls);
    expect(entry).toContain('kill switch');
    expect(entry).not.toContain('a@example.com');
    expect(entry).not.toContain('u1');
  });

  it('treats a send that timed out as possibly delivered, so a reminder is not repeated daily', async () => {
    vi.useFakeTimers();
    sendHtmlEmail.mockReturnValue(new Promise(() => undefined));
    const sending = accountMailer.send('u1', to, { kind: 'deleted' });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await sending).toBe(true);
    vi.useRealTimers();
  });

  it('removes an address the provider repeats in its error', async () => {
    sendHtmlEmail.mockResolvedValue({ ok: false, error: 'Invalid recipient a@example.com' });
    await accountMailer.send('u1', to, { kind: 'deleted' });
    expect(JSON.stringify(logEvent.mock.calls)).not.toContain('a@example.com');
  });

  it('stops one account from using up the daily email allowance', async () => {
    checkRateLimit.mockResolvedValue({ ok: false });
    expect(await accountMailer.send('u1', to, { kind: 'deletion_cancelled' })).toBe(false);
    expect(sendHtmlEmail).not.toHaveBeenCalled();
  });
});
