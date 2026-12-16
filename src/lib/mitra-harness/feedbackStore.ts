import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import type { FeedbackStore, ValidatedFeedbackInput } from './feedback';
import type { FeedbackRating, FeedbackTag, MessageFeedback } from './types';

interface FeedbackDoc {
  _id: ObjectId;
  userId: string;
  conversationId: string;
  messageId: string;
  rating: FeedbackRating;
  tags: FeedbackTag[];
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const toFeedback = (doc: FeedbackDoc): MessageFeedback => ({
  id: doc._id.toString(),
  conversationId: doc.conversationId,
  messageId: doc.messageId,
  rating: doc.rating,
  tags: doc.tags,
  note: doc.note,
  updatedAt: doc.updatedAt,
});

let indexesReady: Promise<unknown> | undefined;

async function collection() {
  const db = await getDb();
  indexesReady ??= (async () => {
    try {
      await db.collection('mitraFeedback').createIndexes([
        { key: { userId: 1, conversationId: 1, messageId: 1 }, name: 'user_conv_msg_unique', unique: true },
        { key: { userId: 1, updatedAt: -1 }, name: 'user_updated_desc' },
      ]);
    } catch {
      /* indexes only affect speed/uniqueness */
    }
  })();
  await indexesReady;
  return db.collection<FeedbackDoc>('mitraFeedback');
}

export const liveFeedbackStore: FeedbackStore = {
  async upsert(userId: string, conversationId: string, input: ValidatedFeedbackInput) {
    const col = await collection();
    const now = new Date();
    const doc = await col.findOneAndUpdate(
      { userId, conversationId, messageId: input.messageId },
      {
        $set: {
          rating: input.rating,
          tags: [...input.tags],
          note: input.note,
          updatedAt: now,
        },
        $setOnInsert: {
          _id: new ObjectId(),
          userId,
          conversationId,
          messageId: input.messageId,
          createdAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    if (!doc) {
      throw new Error('Could not save feedback.');
    }
    return toFeedback(doc);
  },
  async upsertIfMissing(userId: string, conversationId: string, input: ValidatedFeedbackInput) {
    const col = await collection();
    const now = new Date();
    const res = await col.updateOne(
      { userId, conversationId, messageId: input.messageId },
      {
        $setOnInsert: {
          _id: new ObjectId(),
          userId,
          conversationId,
          messageId: input.messageId,
          rating: input.rating,
          tags: [...input.tags],
          note: input.note,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
    return res.upsertedCount > 0;
  },
  async listByConversation(userId, conversationId) {
    const col = await collection();
    const docs = await col.find({ userId, conversationId }).sort({ updatedAt: -1 }).limit(500).toArray();
    return docs.map(toFeedback);
  },
  async deleteByConversation(userId, conversationId) {
    const col = await collection();
    const res = await col.deleteMany({ userId, conversationId });
    return res.deletedCount;
  },
};
