import { cache } from 'react';
import { getDb } from '@/lib/mongodb';
import { DISCLAIMER_VERSION } from '../disclaimer';
import { PolicyUnreadableError } from './readError';
import { policySchema, type InvestmentPolicy } from './schema';

interface PolicyDocument {
  userId: string;
  policy: InvestmentPolicy;
  updatedAt: Date;
}

interface AcknowledgementDocument {
  userId: string;
  version: number;
  acceptedAt: Date;
}

let policyIndexPromise: Promise<unknown> | undefined;
let ackIndexPromise: Promise<unknown> | undefined;

async function policies() {
  const c = (await getDb()).collection<PolicyDocument>('advisor_policies');
  policyIndexPromise ??= c.createIndexes([{ key: { userId: 1 }, name: 'user_id' }]).catch(() => {
    policyIndexPromise = undefined;
  });
  await policyIndexPromise;
  return c;
}
async function acknowledgements() {
  const c = (await getDb()).collection<AcknowledgementDocument>('advisor_acknowledgements');
  ackIndexPromise ??= c.createIndexes([{ key: { userId: 1 }, name: 'user_id' }]).catch(() => {
    ackIndexPromise = undefined;
  });
  await ackIndexPromise;
  return c;
}

/** Null only when nothing is saved. A failed read or an invalid stored policy throws, so it is never taken for "none".
 * Wrapped in React `cache()` so repeated reads within one server render hit MongoDB once (#760). */
export const getPolicy = cache(async (userId: string): Promise<InvestmentPolicy | null> => {
  const doc = await (await policies()).findOne({ userId });
  if (!doc) return null;
  // Re-validate on read: a hand-edited document must not bypass the rulebook.
  const parsed = policySchema.safeParse(doc.policy);
  if (!parsed.success) throw new PolicyUnreadableError();
  return parsed.data;
});

export async function savePolicy(userId: string, policy: InvestmentPolicy): Promise<void> {
  await (await policies()).updateOne(
    { userId },
    { $set: { policy, updatedAt: new Date() } },
    { upsert: true },
  );
}

/** Wrapped in React `cache()` so repeated checks within one server render hit MongoDB once (#760). */
export const hasAcknowledged = cache(async (userId: string): Promise<boolean> => {
  const doc = await (await acknowledgements()).findOne({ userId });
  return !!doc && doc.version >= DISCLAIMER_VERSION;
});

export async function recordAcknowledgement(userId: string): Promise<void> {
  await (await acknowledgements()).updateOne(
    { userId },
    { $set: { version: DISCLAIMER_VERSION, acceptedAt: new Date() } },
    { upsert: true },
  );
}
