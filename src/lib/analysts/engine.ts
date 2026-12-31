// An analyst's life, with its dependencies injected so the cost behaviour is testable (#128, ADR 0058):
//   initiate  - build the dossier once (one AI call), open the journal;
//   heartbeat - the daily check: free detection first, an AI call only for a material event and only under the daily cap.
// A plain recorded fact is always written for an event, so a missing key, a reached cap or a model failure never loses it.

import type { SignalBundle } from '@/lib/ai/stockSignalsServer';
import type { AiConfig } from '@/lib/ai/providers';
import type { z } from 'zod';
import { ANALYST_JOURNAL_SYSTEM, ANALYST_MEMO_SYSTEM, ANALYST_RESEARCH_SYSTEM } from '@/lib/ai/prompts';
import { canSpend, istDay, type Usage } from './caps';
import { detectEvents } from './events';
import { NO_KEY_NOTE } from './keyNote';
import { applyFindings, parseFindings } from './memory';
import { buildJournalPrompt, buildMemoPrompt, buildResearchPrompt, entrySchema, memoSchema, parseCriteria, parseJournalEntry, parseMemo } from './memo';
import { breachEntry, chooseCriteria, defaultCriteria, evaluateCriteria, validateProposed } from './criteria';
import { normalizeUrl } from '@/lib/mitra-chat/webTools';
import type { ActivityAction, ActivityEntry, AlertLevel, AnalystMemory, AnalystSource, AnalystStatus, Dossier, JournalEntry, MaterialEvent, ThesisCriterion, WatchState } from './types';

export interface AnalystRecord {
  userId: string;
  symbol: string;
  source: AnalystSource;
  status: AnalystStatus;
  statusNote: string | null;
  dossier: Dossier | null;
  watch: WatchState;
  lastCheckedAt: Date | null;
  createdAt: Date;
  /** Thesis invalidation criteria; null until they have been set (dossiers written before they existed get defaults at the next check). */
  criteria: ThesisCriterion[] | null;
  /** Automatic retries used after unexpected failures. */
  retryCount: number;
}

type Generated = { ok: true; text: string; model: string; finishReason?: string } | { ok: false; error: string };

/** A search-grounded check: the reply text, and the page addresses that really came back from the searches and page reads in that run. */
export type Researched = { ok: true; text: string; model: string; urls: string[]; searches: number } | { ok: false; error: string; /** False when no AI call was made (web search is switched off), so nothing is counted. */ spent?: boolean };

export interface EngineDeps {
  now: () => Date;
  getAiConfig: (userId: string) => Promise<AiConfig | null>;
  loadData: (symbol: string) => Promise<SignalBundle | null>;
  loadDocuments: (symbol: string) => Promise<Array<{ title: string; url: string }>>;
  /** Asks for output matching `schema` where the provider supports it. The reply comes back as JSON text either way. */
  generate: (config: AiConfig, system: string, prompt: string, schema: z.ZodTypeAny) => Promise<Generated>;
  /**
   * Searches the web for an event and answers in the same shape as `generate`. Absent when web search is not wired (tests, or a switched-off
   * deployment); the check then runs as before without searching.
   */
  research?: (config: AiConfig, system: string, prompt: string, userId: string) => Promise<Researched>;
  getMemory: (userId: string, symbol: string) => Promise<AnalystMemory>;
  /** Applies a change to the memory as it is at write time, so an edit made during a search is not lost. */
  updateMemory: (userId: string, symbol: string, change: (memory: AnalystMemory) => AnalystMemory) => Promise<{ before: AnalystMemory; after: AnalystMemory }>;
  /** The record of what an analyst did, shown on the desk. */
  appendActivity: (entry: Omit<ActivityEntry, 'id'> & { userId: string }) => Promise<void>;
  /** The day's cap on AI calls for one user: small when hosted, high locally. */
  dailyCap: () => number;
  getUsage: (userId: string) => Promise<Usage>;
  /** Counts a call before it is made; false when the cap is used up. */
  reserveCall: (userId: string, now: Date, cap: number) => Promise<boolean>;
  /** Gives back a reserved call that was never made. */
  releaseCall: (userId: string, now: Date) => Promise<void>;
  appendJournal: (entry: Omit<JournalEntry, 'id'> & { userId: string; eventKeys?: string[] }) => Promise<void>;
  /** Which of these event keys the analyst has already journaled. */
  journaledKeys: (userId: string, symbol: string, keys: string[]) => Promise<string[]>;
  saveDossier: (userId: string, symbol: string, dossier: Dossier, watch: WatchState) => Promise<void>;
  saveCheck: (userId: string, symbol: string, watch: WatchState, lastCheckedAt: Date) => Promise<void>;
  saveCriteria: (userId: string, symbol: string, criteria: ThesisCriterion[]) => Promise<void>;
  /** The first criteria of a dossier written without any; a no-op once there are some. */
  seedCriteria: (userId: string, symbol: string, criteria: ThesisCriterion[]) => Promise<void>;
  /** Only the breach flags: the user may be switching or removing criteria at the same time. */
  saveBreaches: (userId: string, symbol: string, flags: Array<Pick<ThesisCriterion, 'id' | 'breached'>>) => Promise<void>;
  /** Tells the user through their own alert channels (in-app, email, and any chat channel they set up). */
  notify: (userId: string, payload: { title: string; body: string; href: string; meta: Record<string, unknown> }) => Promise<void>;
  setStatus: (userId: string, symbol: string, status: AnalystStatus, note: string | null) => Promise<void>;
  /** A key-free diagnostic record (a short snippet of what the model said), written when a reply cannot be used. */
  log: (e: { source: string; message: string; meta: Record<string, unknown> }) => Promise<void>;
}

export type InitiateResult = 'initiated' | 'deferred' | 'needs_key' | 'error';
export type HeartbeatResult = 'quiet' | 'journaled' | 'skipped' | 'no_data';

const ALERT_ORDER: Record<AlertLevel, number> = { low: 0, medium: 1, high: 2 };

const maxAlert = (events: readonly MaterialEvent[]): AlertLevel => events.reduce<AlertLevel>((m, e) => (ALERT_ORDER[e.alert] > ALERT_ORDER[m] ? e.alert : m), 'low');

/** Results come from the peer table's row for this company. */
function resultsOf(bundle: SignalBundle) {
  const t = bundle.raw.peers.find((p) => p.is_target);
  if (!t) return null;
  const n = (v: string | null) => (v === null || !Number.isFinite(Number(v)) ? null : Number(v));
  return { netProfitQtr: n(t.net_profit_qtr), qtrProfitVarPct: n(t.qtr_profit_var_pct), qtrSalesVarPct: n(t.qtr_sales_var_pct) };
}

export async function initiate(a: AnalystRecord, deps: EngineDeps): Promise<InitiateResult> {
  const now = deps.now();
  if (!canSpend(await deps.getUsage(a.userId), now, deps.dailyCap())) return 'deferred';
  const config = await deps.getAiConfig(a.userId);
  if (!config) {
    await deps.setStatus(a.userId, a.symbol, 'initializing', NO_KEY_NOTE);
    return 'needs_key';
  }
  const bundle = await deps.loadData(a.symbol);
  if (!bundle) {
    await deps.setStatus(a.userId, a.symbol, 'error', 'Could not load data for this symbol.');
    return 'error';
  }

  if (!(await deps.reserveCall(a.userId, now, deps.dailyCap()))) return 'deferred';
  const gen = await deps.generate(config, ANALYST_MEMO_SYSTEM, buildMemoPrompt(bundle.context, bundle.signals), memoSchema);
  if (!gen.ok) {
    await deps.setStatus(a.userId, a.symbol, 'error', `The AI provider returned an error: ${gen.error}`.slice(0, 300));
    return 'error';
  }
  const memo = parseMemo(gen.text);
  if (!memo) {
    const cutOff = gen.finishReason === 'length';
    await deps.log({
      source: 'analysts:initiate',
      message: cutOff ? 'Dossier reply was cut off by the output limit' : 'Dossier reply could not be parsed',
      meta: { symbol: a.symbol, finishReason: gen.finishReason, length: gen.text.length, snippet: gen.text.slice(0, 600) },
    });
    await deps.setStatus(a.userId, a.symbol, 'error', cutOff ? 'Mitra ran out of room before finishing the dossier. Resume the analyst to try again.' : 'Mitra returned a memo that could not be read. Resume the analyst to try again.');
    return 'error';
  }

  // The first look is a baseline: remember today's news, filings and results so only later changes are reported.
  const docs = await deps.loadDocuments(a.symbol).catch(() => []);
  const { nextWatch } = detectEvents({ symbol: a.symbol, bars: bundle.raw.bars, range52: bundle.raw.range52, news: bundle.raw.news, documents: docs, results: resultsOf(bundle), watch: a.watch });
  const dossier: Dossier = { ...memo, generatedAt: now.toISOString(), model: gen.model };
  await deps.saveDossier(a.userId, a.symbol, dossier, nextWatch);
  // The analyst's own proposals, checked against the figures; defaults fill any gap so every dossier gets two to four.
  await deps.saveCriteria(a.userId, a.symbol, chooseCriteria(validateProposed(parseCriteria(gen.text), bundle.signals), bundle.signals));
  await deps.appendJournal({ userId: a.userId, symbol: a.symbol, ts: now.toISOString(), kind: 'initiation', title: `Analyst assigned to ${a.symbol}`, body: memo.summary || null, impact: null, alert: 'low' });
  return 'initiated';
}

/** One breach of one criterion per India day, so a check run again after a failed write does not report it twice (#748). */
const breachKey = (metric: string, now: Date): string => `thesis:${metric}:${istDay(now)}`;

/**
 * The thesis criteria, checked with no AI: seeds defaults for a dossier that has none, writes a high-alert journal entry for each new
 * breach and tells the user. Returns the number of new breaches. The entry and notification come before the breach flag is saved, so a
 * failed write is tried again at the next check instead of losing the breach. A failed notification never loses the journal entry.
 */
async function checkCriteria(a: AnalystRecord, bundle: SignalBundle, now: Date, deps: EngineDeps): Promise<number> {
  const current = a.criteria ?? defaultCriteria(bundle.signals);
  const { criteria, breaches } = evaluateCriteria(current, bundle.signals);
  const keys = breaches.map((b) => breachKey(b.criterion.metric, now));
  const journaled = new Set(keys.length > 0 ? await deps.journaledKeys(a.userId, a.symbol, keys) : []);
  for (const b of breaches) {
    const key = breachKey(b.criterion.metric, now);
    if (journaled.has(key)) continue;
    const entry = breachEntry(b, a.symbol, now);
    await deps.appendJournal({ ...entry, userId: a.userId, eventKeys: [key] });
    await deps.notify(a.userId, { title: `${a.symbol}: ${entry.title}`, body: entry.body ?? entry.title, href: `/stock/${a.symbol}`, meta: { symbol: a.symbol, criterion: b.criterion.metric, source: 'thesis-criterion' } }).catch(() => undefined);
  }
  if (a.criteria === null) await deps.seedCriteria(a.userId, a.symbol, criteria);
  else {
    // Evaluation keeps the list's order and changes nothing but the breach flag.
    const flags = criteria.filter((c, i) => c.breached !== current[i].breached).map(({ id, breached }) => ({ id, breached }));
    if (flags.length > 0) await deps.saveBreaches(a.userId, a.symbol, flags);
  }
  return breaches.length;
}

/** Events worth a search: news, filings and results always, and a price, volume or range event only when the heartbeat rated it medium or high. */
const SEARCH_KINDS: readonly string[] = ['news', 'filing', 'earnings'];
const searchWorthy = (events: readonly MaterialEvent[]): boolean => events.some((e) => SEARCH_KINDS.includes(e.kind)) || ALERT_ORDER[maxAlert(events)] >= ALERT_ORDER.medium;

/** Writing the activity record must never lose the check itself. */
async function record(a: AnalystRecord, now: Date, action: ActivityAction, summary: string, callsUsed: number, deps: EngineDeps): Promise<void> {
  await deps.appendActivity({ userId: a.userId, symbol: a.symbol, ts: now.toISOString(), action, summary: summary.slice(0, 240), callsUsed }).catch(() => undefined);
}

interface Researching {
  entry: { title: string; body: string; impact: JournalEntry['impact']; sourceUrl: string | null };
  memoryChanged: boolean;
  searches: number;
  facts: number;
}

/**
 * One search-grounded look at the events (one AI call plus its searches). The entry is the model's reading; memory changes only through
 * `applyFindings`, which keeps just the facts whose source address really came back from this run's searches. Null when it could not be
 * used, so the caller falls back to the plain path.
 */
async function researchEvents(a: AnalystRecord, events: readonly MaterialEvent[], bundle: SignalBundle, config: AiConfig, now: Date, deps: EngineDeps): Promise<Researching | null> {
  if (!deps.research || !a.dossier) return null;
  const memory = await deps.getMemory(a.userId, a.symbol).catch(() => null);
  if (!memory) return null;
  if (!(await deps.reserveCall(a.userId, now, deps.dailyCap()))) return null;
  const run = await deps.research(config, ANALYST_RESEARCH_SYSTEM, buildResearchPrompt(events, bundle.signals, a.dossier, memory), a.userId);
  if (!run.ok) {
    if (run.spent === false) await deps.releaseCall(a.userId, now);
    return null;
  }
  const entry = parseJournalEntry(run.text);
  if (!entry) return null;
  const allowed = new Set(run.urls.flatMap((u) => normalizeUrl(u) ?? []));
  const findings = parseFindings(run.text);
  const { before, after: next } = await deps.updateMemory(a.userId, a.symbol, (current) => applyFindings(current, findings, allowed, now));
  const memoryChanged = next !== before;
  // Only what this run added may be cited: an older change or fact came from a page this check did not read.
  const oldIds = new Set([...before.deltas, ...before.facts].map((x) => x.id));
  const sourceUrl = next.deltas.find((d) => !oldIds.has(d.id))?.source ?? next.facts.filter((f) => !oldIds.has(f.id)).at(-1)?.source ?? null;
  return { entry: { ...entry, sourceUrl }, memoryChanged, searches: run.searches, facts: next.facts.length - before.facts.length };
}

export async function heartbeat(a: AnalystRecord, deps: EngineDeps): Promise<HeartbeatResult> {
  if (a.status !== 'active' || !a.dossier) return 'skipped';
  const now = deps.now();
  const bundle = await deps.loadData(a.symbol);
  if (!bundle) return 'no_data';
  const docs = await deps.loadDocuments(a.symbol).catch(() => []);

  const breached = await checkCriteria(a, bundle, now, deps);

  const inputs = { symbol: a.symbol, bars: bundle.raw.bars, range52: bundle.raw.range52, news: bundle.raw.news, documents: docs, results: resultsOf(bundle), watch: a.watch };
  const detected = detectEvents(inputs);
  // A check that died after writing its entry left the watch state behind: drop what the journal already has, before any paid call.
  const keys = detected.events.flatMap((e) => e.keys);
  const journaled = keys.length > 0 ? new Set(await deps.journaledKeys(a.userId, a.symbol, keys)) : new Set<string>();
  const { events, nextWatch } = journaled.size > 0 ? detectEvents({ ...inputs, journaled }) : detected;
  if (events.length === 0) {
    await deps.saveCheck(a.userId, a.symbol, nextWatch, now);
    // A quiet day is one honest line and no AI or search call.
    const summary = `Checked price, volume, news, filings and results: nothing ${journaled.size > 0 ? 'new since the last journal entry' : 'material'}`;
    if (breached === 0) await record(a, now, 'no_change', summary, 0, deps);
    return breached > 0 ? 'journaled' : 'quiet';
  }

  const filings = events.filter((e) => e.kind === 'filing');
  if (filings.length > 0) await record(a, now, 'filing_check', `Found ${filings.length === 1 ? 'a new filing' : `${filings.length} new filings`}: ${filings[0].title}`, 0, deps);

  const plain = { title: events.map((e) => e.title).join('; ').slice(0, 200), body: null, impact: null };
  let entry: { title: string; body: string | null; impact: JournalEntry['impact']; sourceUrl?: string | null } = plain;
  // AI only when a key exists and the day's cap allows; otherwise the event is still recorded as a plain fact.
  const config = canSpend(await deps.getUsage(a.userId), now, deps.dailyCap()) ? await deps.getAiConfig(a.userId) : null;
  let answered = false;
  if (config && deps.research && searchWorthy(events)) {
    const r = await researchEvents(a, events, bundle, config, now, deps).catch(() => null);
    if (r) {
      entry = { title: r.entry.title || plain.title, body: r.entry.body, impact: r.entry.impact, sourceUrl: r.entry.sourceUrl };
      answered = true;
      await record(a, now, 'web_search', `Searched the web for: ${events[0].title}`, 1 + r.searches, deps);
      if (r.memoryChanged) await record(a, now, 'memory_updated', r.facts > 0 ? `Remembered ${r.facts} new ${r.facts === 1 ? 'fact' : 'facts'} with sources` : 'Noted what changed since the last check', 0, deps);
    }
  }
  if (config && !answered && (await deps.reserveCall(a.userId, now, deps.dailyCap()))) {
    const gen = await deps.generate(config, ANALYST_JOURNAL_SYSTEM, buildJournalPrompt(events, bundle.signals, a.dossier), entrySchema);
    const parsed = gen.ok ? parseJournalEntry(gen.text) : null;
    if (parsed) entry = { title: parsed.title || plain.title, body: parsed.body, impact: parsed.impact };
  }

  await deps.appendJournal({ userId: a.userId, symbol: a.symbol, ts: now.toISOString(), kind: events[0].kind, title: entry.title, body: entry.body, impact: entry.impact, alert: maxAlert(events), sourceUrl: entry.sourceUrl ?? null, eventKeys: events.flatMap((e) => e.keys) });
  await deps.saveCheck(a.userId, a.symbol, nextWatch, now);
  return 'journaled';
}
