import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@/lib/advisor/policy/schema';

vi.mock('@/lib/advisor/guard', () => ({
  advisorGate: async () => ({ ok: true, userId: 'local' }),
}));
vi.mock('@/lib/advisor/policy/store', () => ({
  getPolicy: async () => DEFAULT_POLICY,
}));
vi.mock('@/lib/advisor/policy/readError', () => ({
  policyReadFailure: (e: unknown) => {
    throw e;
  },
}));

import { GET } from './route';

describe('GET /api/advisor/plan', () => {
  it('rejects impossible calendar dates for lastRebalancedOn (#758)', async () => {
    for (const bad of ['2026-13-45', '2026-02-30', '2026-04-31']) {
      const res = await GET(new Request(`http://localhost/api/advisor/plan?lastRebalancedOn=${bad}`));
      expect(res.status).toBe(422);
    }
  });

  it('accepts valid calendar dates for lastRebalancedOn', async () => {
    const res = await GET(new Request('http://localhost/api/advisor/plan?lastRebalancedOn=2026-12-31'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean };
    expect(body.success).toBe(true);
  });
});
