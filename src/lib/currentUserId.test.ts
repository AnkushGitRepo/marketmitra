import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isHosted, resolveToken, isUserPaused, headers, clerkAuth, logAuthFailure } = vi.hoisted(() => ({
  logAuthFailure: vi.fn(),
  isHosted: vi.fn<() => boolean>(),
  resolveToken: vi.fn(),
  isUserPaused: vi.fn<(id: string) => Promise<boolean>>(),
  headers: vi.fn(),
  clerkAuth: vi.fn(),
}));
vi.mock('@/lib/deployment-mode', () => ({ isHosted }));
vi.mock('@/lib/security/authFailureLog', () => ({ logAuthFailure }));
vi.mock('@/lib/tokens/store', () => ({ resolveToken }));
vi.mock('@/lib/account/lifecycleStore', () => ({ isUserPaused }));
vi.mock('next/headers', () => ({ headers }));
vi.mock('@clerk/nextjs/server', () => ({ auth: clerkAuth }));

import { getCurrentUserId } from './currentUserId';

const PAT = `mm_pat_r_${'a'.repeat(43)}`;
const withHeader = (authorization: string | null) => headers.mockResolvedValue(new Headers(authorization ? { authorization } : {}));

beforeEach(() => {
  vi.clearAllMocks();
  isHosted.mockReturnValue(true);
  isUserPaused.mockResolvedValue(false);
  resolveToken.mockResolvedValue({ id: 't1', userId: 'user_a', scope: 'read' });
  clerkAuth.mockResolvedValue({ userId: 'user_clerk' });
  withHeader(null);
});

describe('getCurrentUserId', () => {
  it('is the fixed local user when self-hosted', async () => {
    isHosted.mockReturnValue(false);
    expect(await getCurrentUserId()).toBe('local');
  });

  it('uses the Clerk session when there is no token', async () => {
    expect(await getCurrentUserId()).toBe('user_clerk');
  });

  it('resolves a live token to its owner on a handler that opts in', async () => {
    withHeader(`Bearer ${PAT}`);
    expect(await getCurrentUserId({ allowPat: true })).toBe('user_a');
  });

  it('refuses a token by default, so a new route or method is closed until it opts in', async () => {
    withHeader(`Bearer ${PAT}`);
    expect(await getCurrentUserId()).toBeNull();
    expect(resolveToken).not.toHaveBeenCalled();
    expect(clerkAuth).not.toHaveBeenCalled();
  });

  it('refuses a token on routes that opt out, before even looking it up', async () => {
    withHeader(`Bearer ${PAT}`);
    expect(await getCurrentUserId({ allowPat: false })).toBeNull();
    expect(resolveToken).not.toHaveBeenCalled();
  });

  it('logs a token that is unknown, revoked or expired, and not one that works', async () => {
    withHeader(`Bearer ${PAT}`);
    await getCurrentUserId({ allowPat: true });
    expect(logAuthFailure).not.toHaveBeenCalled();

    resolveToken.mockResolvedValue(null);
    await getCurrentUserId({ allowPat: true });
    withHeader('Bearer mm_pat_nonsense');
    await getCurrentUserId({ allowPat: true });
    expect(logAuthFailure.mock.calls).toEqual([['token-invalid'], ['token-invalid']]);
  });

  it('refuses an unknown token and never falls through to the browser session', async () => {
    withHeader(`Bearer ${PAT}`);
    resolveToken.mockResolvedValue(null);
    expect(await getCurrentUserId({ allowPat: true })).toBeNull();
    expect(clerkAuth).not.toHaveBeenCalled();
  });

  it('stops a deactivated or pending-deletion user\'s token from working (#535)', async () => {
    withHeader(`Bearer ${PAT}`);
    isUserPaused.mockResolvedValue(true);
    expect(await getCurrentUserId({ allowPat: true })).toBeNull();
    expect(isUserPaused).toHaveBeenCalledWith('user_a');
  });

  it('leaves a browser session alone: the page shows its own deactivated gate instead', async () => {
    isUserPaused.mockResolvedValue(true);
    expect(await getCurrentUserId()).toBe('user_clerk');
    expect(isUserPaused).not.toHaveBeenCalled();
  });
});
