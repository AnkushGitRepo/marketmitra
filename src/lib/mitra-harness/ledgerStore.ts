import { ObjectId } from 'mongodb';
import type { PromptMode } from '@/lib/ai/promptMode';
import { getDb } from '@/lib/mongodb';
import { TURN_LEDGER_RETENTION_DAYS, type NewTurnLedgerEntry, type TurnLedgerStore } from './ledger';
import type { MitraSurface, ToolOutcome, TurnLedgerEntry, TurnVerification } from './types';

interface TurnLedgerDoc {
  _id: ObjectId;
  userId: string;
  surface: MitraSurface;
  conversationId: string | null;
  messageId: string | null;
  provider: string;
  model: string;
  promptMode: PromptMode;
  hasAttachments: boolean;
  matchedPlaybooks: string[];
  enabledToolGroups: string[];
  stepsCount: number;
  maxStepsReached: boolean;
  toolCalls: ToolOutcome[];
  toolErrorCount: number;
  retried: boolean;
  aborted: boolean;
  finishReason: string | null;
  latencyMs: number;
  verification: TurnVerification;
  createdAt: Date;
}

let indexesReady: Promise<unknown> | undefined;

async function collection() {
  const db = await getDb();
  indexesReady ??= (async () => {
    try {
      await db.collection('mitraTurnLedger').createIndexes([
        { key: { userId: 1, createdAt: -1 }, name: 'user_created_desc' },
        { key: { createdAt: 1 }, name: 'ttl', expireAfterSeconds: TURN_LEDGER_RETENTION_DAYS * 86_400 },
      ]);
    } catch {
      /* indexes affect speed/TTL only; never fail a chat request */
    }
  })();
  await indexesReady;
  return db.collection<TurnLedgerDoc>('mitraTurnLedger');
}

function toEntry(doc: TurnLedgerDoc): TurnLedgerEntry {
  return {
    id: doc._id.toString(),
    userId: doc.userId,
    surface: doc.surface,
    conversationId: doc.conversationId,
    messageId: doc.messageId,
    provider: doc.provider,
    model: doc.model,
    promptMode: doc.promptMode,
    hasAttachments: doc.hasAttachments,
    matchedPlaybooks: doc.matchedPlaybooks,
    enabledToolGroups: doc.enabledToolGroups,
    stepsCount: doc.stepsCount,
    maxStepsReached: doc.maxStepsReached,
    toolCalls: doc.toolCalls,
    toolErrorCount: doc.toolErrorCount,
    retried: doc.retried,
    aborted: doc.aborted,
    finishReason: doc.finishReason,
    latencyMs: doc.latencyMs,
    verification: doc.verification,
    createdAt: doc.createdAt,
  };
}

export const liveTurnLedgerStore: TurnLedgerStore = {
  async record(entry: NewTurnLedgerEntry) {
    const col = await collection();
    await col.insertOne({
      _id: new ObjectId(),
      ...entry,
      matchedPlaybooks: [...entry.matchedPlaybooks],
      enabledToolGroups: [...entry.enabledToolGroups],
      toolCalls: entry.toolCalls.map((t) => ({ ...t })),
      verification: {
        passed: entry.verification.passed,
        issues: entry.verification.issues.map((i) => ({ ...i })),
      },
    });
  },
  async list(userId, limit = 50) {
    const col = await collection();
    const docs = await col
      .find({ userId })
      .sort({ createdAt: -1 })
      .limit(Math.min(200, Math.max(1, limit)))
      .toArray();
    return docs.map(toEntry);
  },
  async deleteByConversation(userId, conversationId) {
    const col = await collection();
    const res = await col.deleteMany({ userId, conversationId });
    return res.deletedCount;
  },
};
