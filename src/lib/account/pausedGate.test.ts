import { describe, expect, it, vi } from 'vitest';
import { blockedWhilePaused, refusePaused } from './pausedGate';

describe('blockedWhilePaused', () => {
  it('blocks every state-changing API call', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(blockedWhilePaused(method, '/api/holdings'), method).toBe(true);
    }
    expect(blockedWhilePaused('POST', '/api/mitra/conversations/abc/messages')).toBe(true);
  });

  it('allows ordinary reads', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(blockedWhilePaused(method, '/api/holdings'), method).toBe(false);
  });

  it('blocks AI routes even for a GET', () => {
    expect(blockedWhilePaused('GET', '/api/insights/portfolio')).toBe(true);
    expect(blockedWhilePaused('GET', '/api/ai/chat')).toBe(true);
    expect(blockedWhilePaused('GET', '/api/ai')).toBe(true);
    expect(blockedWhilePaused('GET', '/api/airlines')).toBe(false); // a prefix match is by path segment
  });

  it('allows account, export, unsubscribe and the routes that carry no session', () => {
    for (const path of ['/api/settings/account', '/api/settings/export', '/api/email/unsubscribe', '/api/mcp', '/api/cron/account-purge']) {
      expect(blockedWhilePaused('POST', path), path).toBe(false);
    }
    expect(blockedWhilePaused('POST', '/api/settings/account-x')).toBe(true);
  });

  it('leaves pages alone', () => {
    expect(blockedWhilePaused('POST', '/settings')).toBe(false);
  });
});

describe('refusePaused', () => {
  const req = { method: 'POST', path: '/api/holdings' };

  it('answers 423 in the standard envelope for a paused account', async () => {
    const res = await refusePaused(req, async () => 'u1', async () => true);
    expect(res?.status).toBe(423);
    expect(await res?.json()).toMatchObject({ success: false, data: null, error: expect.stringMatching(/paused|deleted/i) });
  });

  it('lets an active account and a signed-out caller through', async () => {
    expect(await refusePaused(req, async () => 'u1', async () => false)).toBeNull();
    const lookup = vi.fn(async () => true);
    expect(await refusePaused(req, async () => null, lookup)).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not even read the session for a request it would allow', async () => {
    const session = vi.fn(async () => 'u1');
    expect(await refusePaused({ method: 'GET', path: '/api/holdings' }, session, async () => true)).toBeNull();
    expect(session).not.toHaveBeenCalled();
  });

  it('fails closed with a 503 when the account state cannot be read', async () => {
    const res = await refusePaused(req, async () => 'u1', async () => Promise.reject(new Error('mongo down')));
    expect(res?.status).toBe(503);
    expect(await res?.text()).not.toContain('mongo down');
  });
});
