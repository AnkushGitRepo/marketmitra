import { ObjectId } from 'mongodb';
import type { UIMessage } from 'ai';
import { getDb } from '@/lib/mongodb';
import {
  DEFAULT_TITLE,
  MAX_CONVERSATIONS_PER_USER,
  MAX_MESSAGES_PER_CONVERSATION,
  SUMMARY_MAX_CHARS,
  TITLE_MAX,
} from './limits';
import { makeTitle } from './title';
import type { Conversation } from './types';

interface ConversationDoc {
  _id: ObjectId;
  userId: string;
  title: string;
  titleSource: 'auto' | 'generated' | 'user';
  messageCount: number;
  summary: string;
  summarizedThrough: number;
  createdAt: Date;
  updatedAt: Date;
}

interface MessageDoc {
  _id?: ObjectId;
  userId: string;
  conversationId: string;
  seq: number;
  message: UIMessage;
  createdAt: Date;
}

interface LegacyChatDoc {
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}

/** Message ids of the carried-over thread, which is how its conversation is recognised. */
const LEGACY_ID_PREFIX = 'legacy-';

const toConversation = (d: ConversationDoc): Conversation => ({
  id: d._id.toString(),
  title: d.title,
  titleSource: d.titleSource,
  messageCount: d.messageCount,
  summary: d.summary,
  summarizedThrough: d.summarizedThrough,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

let indexesReady: Promise<unknown> | undefined;

async function cols() {
  const db = await getDb();
  // Created once per process; keeps list/load/usage queries off collection scans.
  indexesReady ??= (async () => {
    try {
      await Promise.all([
        db.collection('mitraConversations').createIndex({ userId: 1, updatedAt: -1 }),
        db.collection('mitraMessages').createIndex({ conversationId: 1, seq: 1 }),
        db.collection('mitraMessages').createIndex({ userId: 1, conversationId: 1 }),
        db.collection('mitraMessages').createIndex({ userId: 1, createdAt: 1 }),
        db.collection('mitraFiles.files').createIndex({ 'metadata.userId': 1, 'metadata.conversationId': 1 }),
      ]);
    } catch {
      // Indexes only affect speed; never fail a request over them.
      indexesReady = undefined;
    }
  })();
  await indexesReady;
  return {
    conversations: db.collection<ConversationDoc>('mitraConversations'),
    messages: db.collection<MessageDoc>('mitraMessages'),
    legacy: db.collection<LegacyChatDoc>('chatMessages'),
    migrations: db.collection<{ userId: string; closedAt: Date }>('mitraChatMigrations'),
  };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function normaliseTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
}

/** Creates a conversation, or null once the per-user cap is reached. */
export async function createConversation(userId: string, title?: string): Promise<Conversation | null> {
  const { conversations } = await cols();
  if ((await conversations.countDocuments({ userId })) >= MAX_CONVERSATIONS_PER_USER) return null;
  const now = new Date();
  const clean = title ? normaliseTitle(title) : '';
  const doc: ConversationDoc = {
    _id: new ObjectId(),
    userId,
    title: clean || DEFAULT_TITLE,
    titleSource: clean ? 'user' : 'auto',
    messageCount: 0,
    summary: '',
    summarizedThrough: 0,
    createdAt: now,
    updatedAt: now,
  };
  await conversations.insertOne(doc);
  return toConversation(doc);
}

export async function listConversations(userId: string, query?: string, limit = 100): Promise<Conversation[]> {
  const { conversations } = await cols();
  const q = query?.trim().slice(0, 80);
  const filter = q ? { userId, title: { $regex: escapeRegex(q), $options: 'i' } } : { userId };
  const docs = await conversations.find(filter).sort({ updatedAt: -1 }).limit(limit).toArray();
  return docs.map(toConversation);
}

export async function getConversation(userId: string, id: string): Promise<Conversation | null> {
  if (!ObjectId.isValid(id)) return null;
  const { conversations } = await cols();
  const doc = await conversations.findOne({ _id: new ObjectId(id), userId });
  return doc ? toConversation(doc) : null;
}

export async function renameConversation(userId: string, id: string, title: string): Promise<Conversation | null> {
  const clean = normaliseTitle(title);
  if (!clean || !ObjectId.isValid(id)) return null;
  const { conversations } = await cols();
  const doc = await conversations.findOneAndUpdate(
    { _id: new ObjectId(id), userId },
    { $set: { title: clean, titleSource: 'user', updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  return doc ? toConversation(doc) : null;
}

/**
 * Stores a model-written title, but only while the title is still the automatic one: a title the user typed, or one already
 * generated, is never replaced. Returns the conversation as it now stands (changed or not), or null if it does not exist.
 */
export async function setGeneratedTitle(userId: string, id: string, title: string): Promise<Conversation | null> {
  const clean = normaliseTitle(title);
  if (!clean || !ObjectId.isValid(id)) return null;
  const { conversations } = await cols();
  await conversations.updateOne({ _id: new ObjectId(id), userId, titleSource: 'auto' }, { $set: { title: clean, titleSource: 'generated' } });
  return getConversation(userId, id);
}

/**
 * Deletes the conversation and its messages; the caller removes its files. Deleting also closes the legacy carry-over for
 * good (#753): an empty list must never re-import what the user removed. If the chat was the carried-over one, the old
 * rows it came from go too; later widget turns are kept.
 */
export async function deleteConversation(userId: string, id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const { conversations, messages, legacy, migrations } = await cols();
  const conversation = await conversations.findOne({ _id: new ObjectId(id), userId });
  if (!conversation) return false;
  await migrations.updateOne({ userId }, { $set: { closedAt: new Date() } }, { upsert: true });
  const first = await messages.find({ userId, conversationId: id }).sort({ seq: 1 }).limit(1).toArray();
  if (first[0]?.message.id?.startsWith(LEGACY_ID_PREFIX)) {
    await legacy.deleteMany({ userId, createdAt: { $lte: conversation.createdAt } });
  }
  const res = await conversations.deleteOne({ _id: new ObjectId(id), userId });
  if (!res.deletedCount) return false;
  await messages.deleteMany({ userId, conversationId: id });
  return true;
}

export async function loadMessages(userId: string, conversationId: string): Promise<UIMessage[]> {
  const { messages } = await cols();
  const docs = await messages
    .find({ userId, conversationId })
    .sort({ seq: 1 })
    .limit(MAX_MESSAGES_PER_CONVERSATION)
    .toArray();
  // A reply saved before #349 has an empty id, and the chat keys its list by id: give it one that is stable across loads.
  return docs.map((d) => (d.message.id ? d.message : { ...d.message, id: `${conversationId}-${d.seq}` }));
}

function firstUserText(messages: readonly UIMessage[]): string {
  const user = messages.find((m) => m.role === 'user');
  return (
    user?.parts
      .filter((p): p is Extract<UIMessage['parts'][number], { type: 'text' }> => p.type === 'text')
      .map((p) => p.text)
      .join(' ') ?? ''
  );
}

function toDocs(userId: string, conversationId: string, firstSeq: number, newMessages: readonly UIMessage[]): MessageDoc[] {
  const now = Date.now();
  return newMessages.map((message, i) => ({
    _id: new ObjectId(),
    userId,
    conversationId,
    seq: firstSeq + i,
    // The streamed reply can arrive without an id (#349); every stored message needs a unique one.
    message: message.id ? message : { ...message, id: new ObjectId().toString() },
    createdAt: new Date(now + i),
  }));
}

/** Appends messages in order; auto-titles a fresh conversation from its first user message. */
export async function appendMessages(
  userId: string,
  conversationId: string,
  newMessages: readonly UIMessage[]
): Promise<boolean> {
  if (newMessages.length === 0 || !ObjectId.isValid(conversationId)) return false;
  const { conversations, messages } = await cols();
  const _id = new ObjectId(conversationId);
  const before = await conversations.findOneAndUpdate(
    { _id, userId, messageCount: { $lte: MAX_MESSAGES_PER_CONVERSATION - newMessages.length } },
    { $inc: { messageCount: newMessages.length }, $set: { updatedAt: new Date() } },
    { returnDocument: 'before' }
  );
  if (!before) return false;

  await messages.insertMany(toDocs(userId, conversationId, before.messageCount, newMessages));

  if (before.titleSource === 'auto' && before.title === DEFAULT_TITLE) {
    const text = firstUserText(newMessages);
    if (text.trim()) await conversations.updateOne({ _id, userId }, { $set: { title: makeTitle(text) } });
  }
  return true;
}

export interface ReplacementPlan {
  /** The history the new turn is answered from. */
  readonly remaining: UIMessage[];
  /** Ids of the stored messages the new turn will take the place of, in order. */
  readonly replacedIds: string[];
}

const storedId = (conversationId: string, d: MessageDoc): string => d.message.id || `${conversationId}-${d.seq}`;

async function storedMessages(userId: string, conversationId: string): Promise<MessageDoc[]> {
  const { messages } = await cols();
  return messages.find({ userId, conversationId }).sort({ seq: 1 }).limit(MAX_MESSAGES_PER_CONVERSATION).toArray();
}

/**
 * Checks that a redo or edit may replace `targetMessageId` (it must be the last of its role) and returns what would
 * remain. Read-only: the old turn stays until `replaceMessages` has written the new one (#753).
 */
export async function planReplacement(
  userId: string,
  conversationId: string,
  targetMessageId: string,
  role: UIMessage['role']
): Promise<ReplacementPlan | null> {
  if (!ObjectId.isValid(conversationId) || !(await getConversation(userId, conversationId))) return null;
  const docs = await storedMessages(userId, conversationId);
  const idx = docs.findIndex((d) => storedId(conversationId, d) === targetMessageId.trim());
  if (idx === -1 || docs[idx].message.role !== role) return null;
  if (docs.slice(idx + 1).some((d) => d.message.role === role)) return null;
  return {
    remaining: docs.slice(0, idx).map((d) => ({ ...d.message, id: storedId(conversationId, d) })),
    replacedIds: docs.slice(idx).map((d) => storedId(conversationId, d)),
  };
}

/**
 * Writes the new turn, then removes the one it replaces, so a failed write loses nothing. Returns false, changing
 * nothing, when the stored tail is no longer `replacedIds` (another tab moved the chat on).
 */
export async function replaceMessages(
  userId: string,
  conversationId: string,
  replacedIds: readonly string[],
  newMessages: readonly UIMessage[]
): Promise<boolean> {
  if (replacedIds.length === 0 || newMessages.length === 0 || !ObjectId.isValid(conversationId)) return false;
  const { conversations, messages } = await cols();
  const _id = new ObjectId(conversationId);
  const conv = await conversations.findOne({ _id, userId });
  if (!conv) return false;

  const docs = await storedMessages(userId, conversationId);
  const idx = docs.findIndex((d) => storedId(conversationId, d) === replacedIds[0]);
  const tail = idx === -1 ? [] : docs.slice(idx);
  if (tail.length !== replacedIds.length || tail.some((d, i) => storedId(conversationId, d) !== replacedIds[i])) return false;
  const count = idx + newMessages.length;
  if (count > MAX_MESSAGES_PER_CONVERSATION) return false;

  await messages.insertMany(toDocs(userId, conversationId, tail[0].seq, newMessages));
  await messages.deleteMany({ userId, conversationId, _id: { $in: tail.map((d) => d._id!) } });
  await conversations.updateOne(
    { _id, userId },
    { $set: { messageCount: count, summarizedThrough: Math.min(conv.summarizedThrough, idx), updatedAt: new Date() } }
  );
  return true;
}

export async function saveSummary(
  userId: string,
  conversationId: string,
  summary: string,
  summarizedThrough: number
): Promise<void> {
  if (!ObjectId.isValid(conversationId)) return;
  const { conversations } = await cols();
  await conversations.updateOne(
    { _id: new ObjectId(conversationId), userId },
    { $set: { summary: summary.slice(0, SUMMARY_MAX_CHARS), summarizedThrough } }
  );
}

/**
 * One-time carry-over of the widget's single thread (`chatMessages`) into a first
 * conversation, so history isn't lost when the full chat page ships. Runs only for
 * a user with no conversations who has never deleted one; returns the created conversation or null.
 */
export async function migrateLegacyThread(userId: string): Promise<Conversation | null> {
  const { conversations, legacy, migrations } = await cols();
  if ((await conversations.countDocuments({ userId })) > 0) return null;
  if (await migrations.findOne({ userId })) return null;
  const rows = await legacy.find({ userId }).sort({ createdAt: 1 }).toArray();
  if (rows.length === 0) return null;
  const created = await createConversation(userId, 'Earlier chat');
  if (!created) return null;
  const converted: UIMessage[] = rows.map((r, i) => ({
    id: `${LEGACY_ID_PREFIX}${i}`,
    role: r.role,
    parts: [{ type: 'text', text: r.content }],
  }));
  await appendMessages(userId, created.id, converted);
  return getConversation(userId, created.id);
}
