// How the export reads each collection the registry marks `exported` (#739, ADR 0123). The loader map is typed by the
// registry, so marking a collection exported without saying how to read it does not compile. Every read is filtered by
// the caller's user id.

import type { Document } from 'mongodb';
import { USER_DATA, type ExportedCollection } from '@/lib/account/userDataRegistry';
import { listAlerts } from '@/lib/alerts/store';
import { listBullion } from '@/lib/bullion/store';
import { listCash } from '@/lib/cash/store';
import { listEntries } from '@/lib/conviction/store';
import { listHoldings } from '@/lib/holdings';
import { getFileStore } from '@/lib/mitra-chat/gridFsFileStore';
import { listConversations } from '@/lib/mitra-chat/conversations';
import { MAX_CONVERSATIONS_PER_USER } from '@/lib/mitra-chat/limits';
import { liveMemoryStore } from '@/lib/mitra-chat/memory/store';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { getDb } from '@/lib/mongodb';
import { listNotes } from '@/lib/notes/userNotes';
import { listScenarios } from '@/lib/portfolio/scenarioStore';
import { getPreferences } from '@/lib/preferences/store';
import { listBooked } from '@/lib/tax/bookedStore';
import { listPurchaseDates } from '@/lib/tax/dates';
import { listLots } from '@/lib/tax/lotStore';
import { listSnapshots } from '@/lib/tradeJournal/store';
import { listWishlists } from '@/lib/wishlists/userWishlists';

type Loader = (userId: string) => Promise<unknown>;
type Shape = (doc: Document) => Record<string, unknown>;
/** Collections read while the response is being sent (see `conversationItems`). */
type Streamed = 'mitraConversations' | 'mitraMessages';

/** The document as stored, with `_id` as `id`, minus the fields named. */
const without =
  (...omit: string[]): Shape =>
  ({ _id, ...rest }) =>
    Object.fromEntries(Object.entries({ id: _id, ...rest }).filter(([name]) => !omit.includes(name)));

/** Only the fields named: for documents that sit next to credentials, so a new field is left out until it is listed. */
const only =
  (...fields: string[]): Shape =>
  (doc) =>
    Object.fromEntries(fields.filter((name) => doc[name] !== undefined).map((name) => [name, doc[name]]));

/** Moves a field whose name would be dropped by the credential filter to one that says the same thing. */
const renamed =
  (from: string, to: string, shape: Shape): Shape =>
  (doc) => {
    const { [from]: value, ...rest } = shape(doc);
    return value === undefined ? rest : { ...rest, [to]: value };
  };

const rows =
  (name: string, sortBy: string, shape: Shape = without()): Loader =>
  async (userId) => {
    const found = await (await getDb()).collection(name).find({ userId }).sort({ [sortBy]: 1 }).toArray();
    return found.map(shape);
  };

const LOADERS: Record<Exclude<ExportedCollection, Streamed>, Loader> = {
  holdings: listHoldings,
  holdingPurchaseDates: listPurchaseDates,
  holdingLots: listLots,
  bookedGains: listBooked,
  cashEntries: listCash,
  bullionEntries: listBullion,
  whatIfScenarios: listScenarios,
  convictionEntries: listEntries,
  // 0 = no limit: the screens show the newest 500, an export must hold them all.
  tradeJournal: (userId) => listSnapshots(userId, undefined, 0),
  alerts: listAlerts,
  userWishlists: listWishlists,
  notifications: rows('notifications', 'createdAt'),
  stockAnalysts: rows('stockAnalysts', 'createdAt', without('watch', 'retryCount', 'attemptedAt', 'leaseUntil')),
  analystJournal: rows('analystJournal', 'ts'),
  analystUsage: rows('analystUsage', 'day'),
  analystMemory: rows('analystMemory', 'symbol'),
  analystActivity: rows('analystActivity', 'ts'),
  analystDispatches: rows('analystDispatches', 'createdAt', without('emailDetail')),
  agentRuns: rows('agentRuns', 'createdAt', renamed('keyClaims', 'claims', without('lockedAt'))),
  chart_overlay_runs: rows('chart_overlay_runs', 'createdAt'),
  userNotes: listNotes,
  insights: rows('insights', 'generatedAt', renamed('key', 'subject', without('inputHash'))),
  mitraMemories: (userId) => liveMemoryStore.list(userId),
  mitraExperience: (userId) => liveExperienceStore.list(userId),
  mitraFeedback: rows('mitraFeedback', 'createdAt'),
  mitraTurnLedger: rows('mitraTurnLedger', 'createdAt'),
  mitraActions: rows('mitraActions', 'createdAt'),
  chatMessages: rows('chatMessages', 'createdAt'),
  agentSkills: rows('agentSkills', 'createdAt'),
  advisor_policies: rows('advisor_policies', 'updatedAt'),
  advisor_memos: rows('advisor_memos', 'createdAt'),
  advisor_journal: rows('advisor_journal', 'createdAt', renamed('key', 'ref', without())),
  advisor_behaviour: rows('advisor_behaviour', 'lastDipAt'),
  advisor_acknowledgements: rows('advisor_acknowledgements', 'acceptedAt'),
  userSettings: async (userId) => {
    const doc = await (await getDb()).collection('userSettings').findOne({ userId });
    if (!doc) return null;
    const settings = only('aiProvider', 'aiModel', 'telegramChatId', 'autoGuardrailsEnabled', 'emailAlertsEnabled', 'mailingPrefs', 'channelsUpdatedAt', 'updatedAt')(doc);
    const last = doc.lastAlertEmail as Document | undefined;
    return last ? { ...settings, lastAlertEmail: only('at', 'status')(last) } : settings;
  },
  userPreferences: (userId) => getPreferences(userId),
  apiTokens: rows('apiTokens', 'createdAt', only('name', 'scope', 'createdAt', 'expiresAt', 'lastUsedAt', 'revokedAt')),
  welcomeEmails: rows('welcomeEmails', 'updatedAt', only('status', 'attempts', 'updatedAt')),
  mailingLog: rows('mailingLog', 'claimedAt', renamed('key', 'period', only('category', 'key', 'claimedAt'))),
  // The stored `_id` of a usage row contains the user id, so only the counted fields are taken.
  costDaily: rows('costDaily', 'day', renamed('inputTokens', 'input', renamed('outputTokens', 'output', only('day', 'metric', 'calls', 'inputTokens', 'outputTokens')))),
};

/** Every exported field except the streamed ones, loaded together. */
export async function loadSections(userId: string): Promise<Record<string, unknown>> {
  const names = Object.keys(LOADERS) as Array<keyof typeof LOADERS>;
  const entries = await Promise.all(names.map(async (name) => [USER_DATA[name].field, await LOADERS[name](userId)] as const));
  return Object.fromEntries(entries);
}

const CONVERSATION_BATCH = 20;

/** Conversations with their messages, newest first, one query per batch of conversations. */
export async function conversationItems(userId: string): Promise<AsyncIterable<unknown>> {
  const conversations = await listConversations(userId, undefined, MAX_CONVERSATIONS_PER_USER);
  return (async function* () {
    const messages = (await getDb()).collection('mitraMessages');
    for (let start = 0; start < conversations.length; start += CONVERSATION_BATCH) {
      const batch = conversations.slice(start, start + CONVERSATION_BATCH);
      const docs = await messages
        .find({ userId, conversationId: { $in: batch.map((c) => c.id) } })
        .sort({ conversationId: 1, seq: 1 })
        .toArray();
      const byConversation = new Map<string, Document[]>();
      for (const d of docs) byConversation.set(d.conversationId, [...(byConversation.get(d.conversationId) ?? []), d]);
      for (const conversation of batch) {
        yield {
          conversation,
          // A reply saved before #349 has an empty id; give it the same stable one the chat shows.
          messages: (byConversation.get(conversation.id) ?? []).map((d) => (d.message.id ? d.message : { ...d.message, id: `${conversation.id}-${d.seq}` })),
        };
      }
    }
  })();
}

/** Uploaded chat files with their contents, read one file at a time. */
export async function fileItems(userId: string): Promise<AsyncIterable<unknown>> {
  const found = await (await getDb()).collection('mitraFiles.files').find({ 'metadata.userId': userId }).sort({ uploadDate: 1 }).toArray();
  return (async function* () {
    for (const file of found) {
      const id = String(file._id);
      const content = await getFileStore().read(userId, id);
      yield {
        id,
        conversationId: file.metadata.conversationId,
        filename: file.filename,
        mediaType: file.metadata.mediaType,
        size: file.length,
        createdAt: file.uploadDate,
        data: content ? Buffer.from(content.bytes).toString('base64') : null,
      };
    }
  })();
}
