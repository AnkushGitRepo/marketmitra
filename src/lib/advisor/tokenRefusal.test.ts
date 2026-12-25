import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn<(opts?: { allowPat?: boolean }) => Promise<string | null>>(async () => 'local');
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: (o?: { allowPat?: boolean }) => getCurrentUserId(o) }));
vi.mock('@/lib/advisor/flag', () => ({ isAdvisorEnabled: () => true }));
vi.mock('@/lib/advisor/policy/store', () => ({ hasAcknowledged: vi.fn(async () => true) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { advisorGate } from './guard';
import { advisorPageUser } from './pageGuard';

describe('the Advisor never accepts a personal access token', () => {
  beforeEach(() => getCurrentUserId.mockClear());

  it('advisorGate asks for a session user only', async () => {
    await advisorGate();
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });

  it('advisorPageUser asks for a session user only', async () => {
    await advisorPageUser();
    expect(getCurrentUserId).toHaveBeenCalledWith({ allowPat: false });
  });
});
