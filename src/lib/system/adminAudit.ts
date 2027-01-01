import { getDb } from '@/lib/mongodb';

// Lightweight audit trail for operator/admin actions (#733). 90-day TTL so it never grows unbounded.

const COLLECTION = 'adminAudit';
export const ADMIN_AUDIT_TTL_SECONDS = 90 * 24 * 60 * 60;

export interface AdminAuditEntry {
  readonly by: string;
  readonly action: string;
  readonly at: Date;
  readonly meta?: Readonly<Record<string, string | number | boolean | null>>;
}

let indexesReady: Promise<void> | null = null;

function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = (await getDb()).collection<AdminAuditEntry>(COLLECTION);
      await col.createIndex({ at: 1 }, { expireAfterSeconds: ADMIN_AUDIT_TTL_SECONDS, name: 'at_ttl' });
    })().catch((err: unknown) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

/** Records an operator action. Best-effort so an audit write failure never breaks the action itself. */
export async function recordAdminAction(input: Omit<AdminAuditEntry, 'at'> & { readonly at?: Date }): Promise<void> {
  try {
    await ensureIndexes();
    await (await getDb()).collection<AdminAuditEntry>(COLLECTION).insertOne({
      by: input.by,
      action: input.action,
      at: input.at ?? new Date(),
      ...(input.meta ? { meta: input.meta } : {}),
    });
  } catch {
    // Best effort: never turn a completed operator action into a 500.
  }
}
