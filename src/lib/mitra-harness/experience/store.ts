import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import {
  MAX_EXPERIENCE_CHARS,
  MAX_EXPERIENCE_RULES,
  MAX_REFLECTIONS_PER_DAY,
  MAX_TRIGGER_CHARS,
  type ExperienceEvidence,
  type ExperienceRule,
  type ExperienceScope,
  type ExperienceStatus,
} from './rules';

interface ExperienceDoc {
  _id: ObjectId;
  userId: string;
  scope: ExperienceScope;
  trigger: string;
  rule: string;
  evidence: ExperienceEvidence;
  status: ExperienceStatus;
  hitCount: number;
  createdAt: Date;
  updatedAt: Date;
}

interface DailyUsageDoc {
  _id?: ObjectId;
  userId: string;
  day: string;
  count: number;
  expiresAt: Date;
}

const toRule = (d: ExperienceDoc): ExperienceRule => ({
  id: d._id.toString(),
  scope: d.scope,
  trigger: d.trigger,
  rule: d.rule,
  evidence: d.evidence,
  status: d.status,
  hitCount: d.hitCount,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

export interface NewExperienceInput {
  readonly scope: ExperienceScope;
  readonly trigger: string;
  readonly rule: string;
  readonly evidence: ExperienceEvidence;
}

export interface ExperienceStore {
  readonly list: (userId: string) => Promise<ExperienceRule[]>;
  readonly add: (userId: string, input: NewExperienceInput) => Promise<ExperienceRule | null>;
  readonly update: (
    userId: string,
    id: string,
    patch: { readonly trigger?: string; readonly rule?: string; readonly scope?: ExperienceScope; readonly status?: ExperienceStatus }
  ) => Promise<ExperienceRule | null>;
  readonly remove: (userId: string, id: string) => Promise<ExperienceRule | null>;
  readonly removeAll: (userId: string) => Promise<number>;
  readonly countToday: (userId: string, day: string) => Promise<number>;
  readonly claimDailySlot: (userId: string, day: string, maxPerDay?: number) => Promise<boolean>;
}

let indexesReady: Promise<unknown> | undefined;

async function collections() {
  const db = await getDb();
  indexesReady ??= (async () => {
    try {
      await Promise.all([
        db.collection('mitraExperience').createIndex({ userId: 1, updatedAt: -1 }, { name: 'user_updated_desc' }),
        db.collection('mitraReflectionUsage').createIndex({ userId: 1, day: 1 }, { name: 'user_day_unique', unique: true }),
        db.collection('mitraReflectionUsage').createIndex({ expiresAt: 1 }, { name: 'ttl', expireAfterSeconds: 0 }),
      ]);
    } catch {
      /* indexes only affect speed/TTL */
    }
  })();
  await indexesReady;
  return {
    experience: db.collection<ExperienceDoc>('mitraExperience'),
    usage: db.collection<DailyUsageDoc>('mitraReflectionUsage'),
  };
}

export const liveExperienceStore: ExperienceStore = {
  async list(userId) {
    const { experience } = await collections();
    const docs = await experience.find({ userId }).sort({ updatedAt: -1 }).limit(MAX_EXPERIENCE_RULES).toArray();
    return docs.map(toRule);
  },
  async add(userId, input) {
    const { experience } = await collections();
    if ((await experience.countDocuments({ userId })) >= MAX_EXPERIENCE_RULES) return null;
    const now = new Date();
    const doc: ExperienceDoc = {
      _id: new ObjectId(),
      userId,
      scope: input.scope,
      trigger: input.trigger.slice(0, MAX_TRIGGER_CHARS),
      rule: input.rule.slice(0, MAX_EXPERIENCE_CHARS),
      evidence: input.evidence,
      status: 'active',
      hitCount: 1,
      createdAt: now,
      updatedAt: now,
    };
    await experience.insertOne(doc);
    return toRule(doc);
  },
  async update(userId, id, patch) {
    if (!ObjectId.isValid(id)) return null;
    const { experience } = await collections();
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.trigger !== undefined) set.trigger = patch.trigger.slice(0, MAX_TRIGGER_CHARS);
    if (patch.rule !== undefined) set.rule = patch.rule.slice(0, MAX_EXPERIENCE_CHARS);
    if (patch.scope !== undefined) set.scope = patch.scope;
    if (patch.status !== undefined) set.status = patch.status;
    const inc = patch.rule !== undefined ? { $inc: { hitCount: 1 } } : {};
    const doc = await experience.findOneAndUpdate(
      { _id: new ObjectId(id), userId },
      { $set: set, ...inc },
      { returnDocument: 'after' }
    );
    return doc ? toRule(doc) : null;
  },
  async remove(userId, id) {
    if (!ObjectId.isValid(id)) return null;
    const { experience } = await collections();
    const doc = await experience.findOneAndDelete({ _id: new ObjectId(id), userId });
    return doc ? toRule(doc) : null;
  },
  async removeAll(userId) {
    const { experience } = await collections();
    return (await experience.deleteMany({ userId })).deletedCount;
  },
  async countToday(userId, day) {
    const { usage } = await collections();
    const doc = await usage.findOne({ userId, day });
    return doc?.count ?? 0;
  },
  async claimDailySlot(userId, day, maxPerDay = MAX_REFLECTIONS_PER_DAY) {
    const { usage } = await collections();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    // Atomic increment below cap prevents concurrent requests from overshooting the BYO-key daily limit.
    const existing = await usage.findOneAndUpdate(
      { userId, day, count: { $lt: maxPerDay } },
      { $inc: { count: 1 } },
      { returnDocument: 'after' }
    );
    if (existing) return true;
    try {
      await usage.insertOne({ userId, day, count: 1, expiresAt });
      return true;
    } catch {
      // Duplicate key race: another request inserted count=1; try one more bounded increment.
      const retried = await usage.findOneAndUpdate(
        { userId, day, count: { $lt: maxPerDay } },
        { $inc: { count: 1 } },
        { returnDocument: 'after' }
      );
      return Boolean(retried);
    }
  },
};
