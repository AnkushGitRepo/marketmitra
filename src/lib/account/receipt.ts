import { createHash } from 'node:crypto';

// Pure helpers for durable DPDP erasure receipts (#1168): stores only a SHA-256 hash of the user id
// (never the raw id, email, or any content), the erased document count, and timestamps.

export const RECEIPT_TTL_SECONDS = 365 * 24 * 60 * 60;

export interface ErasureReceipt {
  readonly userHash: string;
  readonly erasedDocuments: number;
  readonly signInDeleted: boolean;
  readonly completedAt: Date;
}

export function hashUserIdForReceipt(userId: string): string {
  return createHash('sha256').update(`marketmitra-erasure-v1:${userId}`).digest('hex');
}

export function buildErasureReceipt(input: {
  readonly userId: string;
  readonly erasedDocuments: number;
  readonly signInDeleted: boolean;
  readonly completedAt: Date;
}): ErasureReceipt {
  return {
    userHash: hashUserIdForReceipt(input.userId),
    erasedDocuments: input.erasedDocuments,
    signInDeleted: input.signInDeleted,
    completedAt: input.completedAt,
  };
}
