import { describe, expect, it } from 'vitest';
import { buildErasureReceipt, hashUserIdForReceipt, RECEIPT_TTL_SECONDS } from './receipt';

describe('erasure receipt (#1168)', () => {
  it('uses a deterministic SHA-256 hash and never stores the raw user id', () => {
    const raw = 'user_2abcXYZ123';
    const hash = hashUserIdForReceipt(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain(raw);
    expect(hashUserIdForReceipt(raw)).toBe(hash);
    expect(hashUserIdForReceipt('user_other')).not.toBe(hash);
  });

  it('builds a receipt without raw userId and sets a 1-year TTL', () => {
    const completedAt = new Date('2027-01-01T12:00:00Z');
    const receipt = buildErasureReceipt({
      userId: 'user_2abcXYZ123',
      erasedDocuments: 14,
      signInDeleted: true,
      completedAt,
    });
    expect(receipt).toEqual({
      userHash: hashUserIdForReceipt('user_2abcXYZ123'),
      erasedDocuments: 14,
      signInDeleted: true,
      completedAt,
    });
    expect('userId' in receipt).toBe(false);
    expect(RECEIPT_TTL_SECONDS).toBe(365 * 24 * 60 * 60);
  });
});
