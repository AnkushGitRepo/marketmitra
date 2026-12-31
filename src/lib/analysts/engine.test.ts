import { beforeEach, describe, expect, it } from 'vitest';
import { buildSignals } from '@/lib/stock/signals';
import { DAILY_AI_CAP } from './caps';
import { heartbeat, initiate, type EngineDeps, type Researched } from './engine';
import { emptyMemory } from './memory';
import { EMPTY_WATCH, type AnalystMemory, type Dossier, type JournalEntry, type ThesisCriterion } from './types';

const NOW = new Date('2026-11-11T11:00:00Z'); // 16:30 IST
const signals = buildSignals({ sector: null, industry: null, ratios: [], peers: [], price: 100, bars: [], range52: null, profitAndLoss: [], balanceSheet: [], cashFlow: [], shareholding: [], news: [] });
const bar = (i: number, close: number, volume = 1000) => ({ time: `d${String(i).padStart(2, '0')}`, open: close, high: close, low: close, close, volume });
const quiet = Array.from({ length: 25 }, (_, i) => bar(i, 100));
const spike = [...quiet.slice(0, 24), bar(24, 106)];

const memoJson = JSON.stringify({ summary: 'A steady company.', business: 'Makes things.', strengths: [{ title: 'Debt', text: 'Low debt.' }], vulnerabilities: [{ title: 'Margins', text: 'Thin.' }], notAvailable: ['Concalls'], criteria: [] });
const withRoce = (roce: number | null) => ({ ...signals, quality: { ...signals.quality, roce }, ownership: { ...signals.ownership, promoter: { pct: 56, delta1q: null, delta4q: 0 } } });
const entryJson = JSON.stringify({ title: 'Price jump', body: 'Moved +6% on volume.', impact: 'neutral' });

let journal: JournalEntry[];
let saved: { dossier?: Dossier; watch?: unknown; status?: string; note?: string | null; lastChecked?: Date };
let usage: { day: string; count: number };
let reply: { ok: boolean; text?: string; error?: string };
let calls: number;
let aiKey: object | null;
let bars: typeof quiet;
let logs: Array<{ source: string; meta: Record<string, unknown> }>;
let finish: string | undefined;
let seenSystem: string[];
let seenSchemas: unknown[];
let liveSignals: typeof signals;
let savedCriteria: ThesisCriterion[] | undefined;
let savedBreaches: Array<{ id: string; breached: boolean }> | undefined;
let notices: Array<{ title: string; body: string; href: string }>;
let notifyFails: boolean;
let memory: AnalystMemory;
let savedMemory: AnalystMemory | null;
/** What the store holds by the time the check writes, when the user edited memory during the search. */
let storedMemory: AnalystMemory | null;
let activity: Array<{ action: string; summary: string; callsUsed: number }>;
let researchCalls: number;
let researchReply: Researched;

const analyst = (over: Record<string, unknown> = {}) => ({ userId: 'u1', symbol: 'ACC', source: 'holding' as const, status: 'active' as const, statusNote: null, dossier: { summary: 's', business: 'b', strengths: [], vulnerabilities: [], notAvailable: [], generatedAt: '', model: '' } as Dossier, watch: EMPTY_WATCH, lastCheckedAt: null as Date | null, createdAt: new Date('2026-11-01T00:00:00Z'), criteria: null as ThesisCriterion[] | null, retryCount: 0, ...over });

const deps = (): EngineDeps => ({
  now: () => NOW,
  getAiConfig: async () => aiKey as never,
  loadData: async () => ({ context: { symbol: 'ACC', company: { name: 'ACC', sector: null, industry: null, about: null }, latestClose: 100, news: [] }, signals: liveSignals, raw: { bars, range52: null, news: [], peers: [] } }),
  loadDocuments: async () => [],
  generate: async (_c, system, _p, schema) => {
    calls += 1;
    seenSystem.push(system);
    seenSchemas.push(schema);
    return reply.ok ? { ok: true as const, text: reply.text ?? '', model: 'm', finishReason: finish } : { ok: false as const, error: reply.error ?? 'boom' };
  },
  research: async () => {
    researchCalls += 1;
    return researchReply;
  },
  getMemory: async () => memory,
  updateMemory: async (_u, _s, change) => {
    const before = storedMemory ?? memory;
    const after = change(before);
    if (after !== before) savedMemory = after;
    return { before, after };
  },
  appendActivity: async (e) => void activity.push({ action: e.action, summary: e.summary, callsUsed: e.callsUsed }),
  dailyCap: () => DAILY_AI_CAP,
  getUsage: async () => usage,
  reserveCall: async (_u, _now, cap) => {
    if (usage.count >= cap) return false;
    usage = { day: usage.day, count: usage.count + 1 };
    return true;
  },
  releaseCall: async () => {
    usage = { day: usage.day, count: usage.count - 1 };
  },
  appendJournal: async (e) => void journal.push({ ...e, id: String(journal.length) }),
  journaledKeys: async (_u, _s, keys) => keys.filter((k) => journal.some((j) => (j as { eventKeys?: string[] }).eventKeys?.includes(k))),
  saveDossier: async (_u, _s, dossier, watch) => void Object.assign(saved, { dossier, watch, status: 'active' }),
  saveCheck: async (_u, _s, watch, lastChecked) => void Object.assign(saved, { watch, lastChecked }),
  setStatus: async (_u, _s, status, note) => void Object.assign(saved, { status, note }),
  saveCriteria: async (_u, _s, criteria) => void (savedCriteria = criteria),
  seedCriteria: async (_u, _s, criteria) => void (savedCriteria = criteria),
  saveBreaches: async (_u, _s, flags) => void (savedBreaches = flags),
  notify: async (_u, p) => {
    if (notifyFails) throw new Error('channel down');
    notices.push(p);
  },
  log: async (e) => void logs.push(e),
});

beforeEach(() => {
  savedBreaches = undefined;
  memory = emptyMemory();
  savedMemory = null;
  storedMemory = null;
  activity = [];
  researchCalls = 0;
  // Unless a test sets one, web search is "off": no call is made or counted.
  researchReply = { ok: false, error: 'off', spent: false };
  journal = [];
  logs = [];
  seenSystem = [];
  seenSchemas = [];
  liveSignals = signals;
  savedCriteria = undefined;
  notices = [];
  notifyFails = false;
  finish = 'stop';
  saved = {};
  usage = { day: '2026-11-11', count: 0 };
  reply = { ok: true, text: memoJson };
  calls = 0;
  aiKey = {};
  bars = quiet;
});

describe('initiate', () => {
  it('writes the dossier, makes the analyst active and opens the journal with an initiation entry', async () => {
    const r = await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    expect(r).toBe('initiated');
    expect(saved.status).toBe('active');
    expect(saved.dossier?.summary).toBe('A steady company.');
    expect(journal[0]).toMatchObject({ kind: 'initiation', symbol: 'ACC' });
    expect(usage.count).toBe(1);
  });
  it('waits, without calling the model, when the daily cap is reached', async () => {
    usage = { day: '2026-11-11', count: DAILY_AI_CAP };
    expect(await initiate(analyst({ status: 'initializing', dossier: null }), deps())).toBe('deferred');
    expect(calls).toBe(0);
    expect(saved.status).toBeUndefined();
  });
  it('waits for a key, and says so, when none is available', async () => {
    aiKey = null;
    expect(await initiate(analyst({ status: 'initializing', dossier: null }), deps())).toBe('needs_key');
    expect(saved).toMatchObject({ status: 'initializing', note: expect.stringMatching(/AI key/i) });
    expect(calls).toBe(0);
  });
  it('pauses with the reason on a provider error, and on an unreadable memo, rather than retrying forever', async () => {
    reply = { ok: false, error: 'API key not valid' };
    expect(await initiate(analyst({ status: 'initializing', dossier: null }), deps())).toBe('error');
    expect(saved).toMatchObject({ status: 'error', note: expect.stringContaining('API key not valid') });
    reply = { ok: true, text: 'not json' };
    saved = {};
    expect(await initiate(analyst({ status: 'initializing', dossier: null }), deps())).toBe('error');
    expect(saved.status).toBe('error');
  });
});

describe('system prompts', () => {
  it('asks the model for the dossier JSON on initiation, and for a journal entry JSON on a material event', async () => {
    await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    expect(seenSystem[0]).toMatch(/Reply with ONLY a JSON object/);
    expect(seenSystem[0]).toMatch(/"strengths"/);
    bars = spike;
    reply = { ok: true, text: entryJson };
    await heartbeat(analyst(), deps());
    expect(seenSystem[1]).toMatch(/Reply with ONLY a JSON object/);
    expect(seenSystem[1]).toMatch(/"impact"/);
    expect(seenSystem.every((s) => s && s.length > 200)).toBe(true);
  });
});

describe('constrained output', () => {
  it('asks the provider for schema-matching output for both the dossier and the journal entry', async () => {
    await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    bars = spike;
    reply = { ok: true, text: entryJson };
    await heartbeat(analyst(), deps());
    const [memoS, entryS] = seenSchemas as Array<{ safeParse: (v: unknown) => { success: boolean } }>;
    expect(memoS.safeParse(JSON.parse(memoJson)).success).toBe(true);
    expect(memoS.safeParse({ summary: 'only' }).success).toBe(false);
    expect(entryS.safeParse(JSON.parse(entryJson)).success).toBe(true);
    expect(entryS.safeParse({ title: 't', body: 'b', impact: 'bullish' }).success).toBe(false);
  });
});

describe('initiate - unreadable dossier replies (#128)', () => {
  it('logs a short key-free snippet and the finish reason, so the cause can be diagnosed', async () => {
    reply = { ok: true, text: 'x'.repeat(2000) };
    await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    expect(logs[0].source).toBe('analysts:initiate');
    expect((logs[0].meta.snippet as string).length).toBe(600);
    expect(logs[0].meta.finishReason).toBe('stop');
  });
  it('tells a cut-off reply apart from a malformed one', async () => {
    reply = { ok: true, text: '{"summary":"abc","strengths":[{"title":"x","te' };
    finish = 'length';
    await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    expect(saved.note).toMatch(/ran out of room/i);
  });
});

describe('heartbeat', () => {
  it('costs nothing on a quiet day: no model call, no journal entry, and the check is recorded', async () => {
    expect(await heartbeat(analyst(), deps())).toBe('quiet');
    expect(calls).toBe(0);
    expect(journal).toHaveLength(0);
    expect(usage.count).toBe(0);
    expect(saved.lastChecked).toEqual(NOW);
  });
  it('writes an AI journal entry for a material event and counts one call', async () => {
    bars = spike;
    reply = { ok: true, text: entryJson };
    expect(await heartbeat(analyst(), deps())).toBe('journaled');
    expect(calls).toBe(1);
    expect(usage.count).toBe(1);
    expect(journal[0]).toMatchObject({ kind: 'price', title: 'Price jump', body: 'Moved +6% on volume.', impact: 'neutral', alert: 'medium' });
  });
  it('still records the event as a plain fact when the cap is reached, with no model call', async () => {
    bars = spike;
    usage = { day: '2026-11-11', count: DAILY_AI_CAP };
    expect(await heartbeat(analyst(), deps())).toBe('journaled');
    expect(calls).toBe(0);
    expect(journal[0]).toMatchObject({ kind: 'price', body: null, impact: null });
    expect(journal[0].title).toMatch(/\+6\.0%/);
  });
  it('falls back to the plain fact if the model fails or returns something unreadable, and never loses the event', async () => {
    bars = spike;
    reply = { ok: false, error: 'quota' };
    await heartbeat(analyst(), deps());
    expect(journal[0]).toMatchObject({ body: null });
    journal = [];
    reply = { ok: true, text: 'garbage' };
    await heartbeat(analyst(), deps());
    expect(journal[0]).toMatchObject({ body: null });
  });
  it('does not report the same event again on the next check', async () => {
    bars = spike;
    reply = { ok: true, text: entryJson };
    await heartbeat(analyst(), deps());
    const watch = saved.watch as typeof EMPTY_WATCH;
    journal = [];
    // the same close again: price event keys by day, so a second pass over the same bar is not new news,
    // but a price event is a daily fact; what must not repeat is anything tracked in the watch state
    await heartbeat(analyst({ watch }), deps());
    expect(journal.filter((e) => e.kind === 'range' || e.kind === 'news' || e.kind === 'filing')).toHaveLength(0);
  });
  it('skips a paused analyst entirely', async () => {
    bars = spike;
    expect(await heartbeat(analyst({ status: 'paused' }), deps())).toBe('skipped');
    expect(calls).toBe(0);
    expect(journal).toHaveLength(0);
  });
});

describe('thesis criteria (#130)', () => {
  const roceBelow10: ThesisCriterion = { id: 'roce', metric: 'roce', op: 'below', threshold: 10, baseline: 14, why: '', source: 'analyst', enabled: true, breached: false };

  it('saves the analyst\'s proposals at initiation, checked against the figures, with defaults topping up a short list', async () => {
    liveSignals = withRoce(14);
    reply = { ok: true, text: JSON.stringify({ ...JSON.parse(memoJson), criteria: [{ metric: 'roce', threshold: 10, why: 'Core of the thesis.' }, { metric: 'roce', threshold: 99 }, { metric: 'sharePrice', threshold: 1 }] }) };
    await initiate(analyst({ status: 'initializing', dossier: null }), deps());
    expect(savedCriteria?.[0]).toMatchObject({ metric: 'roce', threshold: 10, source: 'analyst', why: 'Core of the thesis.' });
    expect(savedCriteria?.some((c) => c.source === 'default')).toBe(true);
    expect(savedCriteria?.length).toBeLessThanOrEqual(4);
  });
  it('seeds free defaults at the next check for a dossier written before criteria existed', async () => {
    liveSignals = withRoce(14);
    await heartbeat(analyst({ criteria: null }), deps());
    expect(savedCriteria?.length).toBeGreaterThan(0);
    expect(savedCriteria?.every((c) => c.source === 'default')).toBe(true);
    expect(calls).toBe(0);
  });
  it('writes a high-alert thesis entry and notifies on a breach, with no AI call, and counts the day as journaled', async () => {
    liveSignals = withRoce(8);
    expect(await heartbeat(analyst({ criteria: [roceBelow10] }), deps())).toBe('journaled');
    expect(calls).toBe(0);
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ kind: 'thesis', alert: 'high', impact: 'negative', title: 'Thesis check: ROCE below 10%' });
    expect(journal[0].body).toMatch(/not a recommendation/);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ title: 'ACC: Thesis check: ROCE below 10%', href: '/stock/ACC' });
    expect(savedBreaches).toEqual([{ id: 'roce', breached: true }]);
  });
  it('writes only the breach flags that changed, so a criterion the user edits meanwhile is left alone (#748)', async () => {
    liveSignals = withRoce(8);
    await heartbeat(analyst({ criteria: [roceBelow10] }), deps());
    expect(savedBreaches).toEqual([{ id: 'roce', breached: true }]);
    expect(savedCriteria).toBeUndefined();
  });
  it('does not repeat a breach on the next check, and keeps the entry if the notification fails', async () => {
    liveSignals = withRoce(8);
    expect(await heartbeat(analyst({ criteria: [{ ...roceBelow10, breached: true }] }), deps())).toBe('quiet');
    expect(journal).toHaveLength(0);
    notifyFails = true;
    expect(await heartbeat(analyst({ criteria: [roceBelow10] }), deps())).toBe('journaled');
    expect(journal).toHaveLength(1);
  });
  it('journals and notifies a breach before marking it breached, so a failed write cannot lose it (#748)', async () => {
    liveSignals = withRoce(8);
    const broken = { ...deps(), appendJournal: async () => Promise.reject(new Error('db down')) };
    await expect(heartbeat(analyst({ criteria: [roceBelow10] }), broken)).rejects.toThrow('db down');
    expect(savedBreaches).toBeUndefined();
    expect(notices).toHaveLength(0);
  });
  it('does not report a breach twice when saving its flag failed after it was journaled (#748)', async () => {
    liveSignals = withRoce(8);
    const broken = { ...deps(), saveBreaches: async () => Promise.reject(new Error('db down')) };
    await expect(heartbeat(analyst({ criteria: [roceBelow10] }), broken)).rejects.toThrow('db down');
    expect(await heartbeat(analyst({ criteria: [roceBelow10] }), deps())).toBe('journaled');
    expect(journal).toHaveLength(1);
    expect(notices).toHaveLength(1);
    expect(savedBreaches).toEqual([{ id: 'roce', breached: true }]);
  });
  it('ignores a disabled criterion', async () => {
    liveSignals = withRoce(8);
    expect(await heartbeat(analyst({ criteria: [{ ...roceBelow10, enabled: false }] }), deps())).toBe('quiet');
    expect(journal).toHaveLength(0);
  });
});

describe('heartbeat with web search (#612)', () => {
  const found = (over: Partial<Extract<Researched, { ok: true }>> = {}, body: Record<string, unknown> = {}): Researched => ({
    ok: true,
    model: 'm',
    searches: 2,
    urls: ['https://www.bseindia.com/a'],
    text: JSON.stringify({ title: 'Promoter sold 1.2%', body: 'A block deal sold 1.2% at Rs 1,050.', impact: 'negative', facts: [{ fact: 'Promoter sold 1.2% via block deal.', source: 'https://www.bseindia.com/a' }], delta: { was: 'Promoter held 56.7%.', now: 'Promoter holds 55.5%.', source: 'https://www.bseindia.com/a' }, openQuestions: ['Was the price disclosed?'], ...body }),
    ...over,
  });

  it('a quiet day writes one no_change record and makes no model and no search call', async () => {
    expect(await heartbeat(analyst(), deps())).toBe('quiet');
    expect(calls).toBe(0);
    expect(researchCalls).toBe(0);
    expect(usage.count).toBe(0);
    expect(activity).toEqual([{ action: 'no_change', summary: expect.stringMatching(/nothing material/), callsUsed: 0 }]);
    expect(savedMemory).toBeNull();
  });
  it('searches for a material event, keeps the sourced facts and the change, and logs what it did', async () => {
    bars = spike;
    researchReply = found();
    expect(await heartbeat(analyst(), deps())).toBe('journaled');
    expect(researchCalls).toBe(1);
    expect(calls).toBe(0);
    expect(usage.count).toBe(1);
    expect(journal[0]).toMatchObject({ title: 'Promoter sold 1.2%', body: expect.stringContaining('1.2%'), impact: 'negative', sourceUrl: 'https://www.bseindia.com/a' });
    expect(savedMemory?.facts[0]).toMatchObject({ source: 'https://www.bseindia.com/a', origin: 'agent' });
    expect(savedMemory?.deltas[0]).toMatchObject({ was: 'Promoter held 56.7%.', now: 'Promoter holds 55.5%.' });
    expect(activity.map((a) => a.action)).toEqual(['web_search', 'memory_updated']);
    expect(activity[0].callsUsed).toBe(3);
  });
  it('adds its findings to the memory as it is at write time, keeping what the user wrote during the search (#748)', async () => {
    reply = { ok: true, text: entryJson };
    bars = spike;
    researchReply = found();
    storedMemory = { ...emptyMemory(), facts: [{ id: 'mine', fact: 'Written while searching.', source: null, updatedAt: NOW.toISOString(), origin: 'user' }] };
    await heartbeat(analyst(), deps());
    expect(savedMemory?.facts.map((f) => f.id)).toContain('mine');
    expect(savedMemory?.facts.length).toBeGreaterThan(1);
  });
  it('drops a fact whose address the search did not return, and gives the entry no source link', async () => {
    bars = spike;
    researchReply = found({ urls: ['https://news.example/other'] }, { openQuestions: [] });
    await heartbeat(analyst(), deps());
    expect(savedMemory).toBeNull();
    expect(journal[0]).toMatchObject({ body: expect.any(String), sourceUrl: null });
    expect(activity.map((a) => a.action)).toEqual(['web_search']);
  });
  it('falls back to the plain journal call when the search fails, and never loses the event', async () => {
    bars = spike;
    researchReply = { ok: false, error: 'providers down' };
    reply = { ok: true, text: entryJson };
    await heartbeat(analyst(), deps());
    expect(calls).toBe(1);
    expect(usage.count).toBe(2);
    expect(journal[0]).toMatchObject({ title: 'Price jump' });
  });
  it('counts no call and falls back quietly when web search is switched off', async () => {
    bars = spike;
    researchReply = { ok: false, error: 'off', spent: false };
    reply = { ok: true, text: entryJson };
    await heartbeat(analyst(), deps());
    expect(usage.count).toBe(1);
    expect(journal[0]).toMatchObject({ title: 'Price jump' });
  });
  it('does not search, and records a plain fact, when the cap is reached or there is no key', async () => {
    bars = spike;
    usage = { day: '2026-11-11', count: DAILY_AI_CAP };
    await heartbeat(analyst(), deps());
    expect(researchCalls).toBe(0);
    aiKey = null;
    usage = { day: '2026-11-11', count: 0 };
    await heartbeat(analyst(), deps());
    expect(researchCalls).toBe(0);
    expect(journal.every((j) => j.body === null)).toBe(true);
  });
  it('cites only a page this check read, never an older change or fact (#748)', async () => {
    bars = spike;
    memory = {
      facts: [{ id: 'f1', fact: 'Old fact.', source: 'https://old.example/f', updatedAt: NOW.toISOString(), origin: 'agent' }],
      deltas: [{ id: 'd1', was: 'a', now: 'b', source: 'https://old.example/d', detectedAt: NOW.toISOString() }],
      openQuestions: [],
      updatedAt: null,
    };
    researchReply = found({}, { facts: [], delta: null });
    await heartbeat(analyst(), deps());
    expect(journal[0].sourceUrl).toBeNull();
    journal = [];
    researchReply = found({}, { delta: null });
    await heartbeat(analyst(), deps());
    expect(journal[0].sourceUrl).toBe('https://www.bseindia.com/a');
  });
});

describe('a call is counted before it is made (#748)', () => {
  it('still counts a call that throws', async () => {
    const throwing: EngineDeps = { ...deps(), generate: async () => Promise.reject(new Error('socket hang up')) };
    await expect(initiate(analyst({ status: 'initializing', dossier: null }), throwing)).rejects.toThrow('socket hang up');
    expect(usage.count).toBe(1);
  });

  it('makes no call when another run took the last one', async () => {
    const full: EngineDeps = { ...deps(), reserveCall: async () => false };
    expect(await initiate(analyst({ status: 'initializing', dossier: null }), full)).toBe('deferred');
    expect(calls).toBe(0);
  });
});

describe('a check that died before saving what it saw (#748)', () => {
  const news = [1, 2].map((n) => ({ url: `https://news.example/${n}`, title: `Headline ${n}`, published_at: NOW.toISOString(), sentiment: 'negative' as const }));
  const withNews = (items: typeof news): EngineDeps['loadData'] => async () => ({ context: { symbol: 'ACC', company: { name: 'ACC', sector: null, industry: null, about: null }, latestClose: 100, news: [] }, signals, raw: { bars, range52: null, news: items, peers: [] } }) as never;
  const crash = async () => {
    throw new Error('killed');
  };

  it('does not pay for, or journal, the same events again', async () => {
    reply = { ok: true, text: entryJson };
    bars = spike;
    const d = { ...deps(), loadData: withNews(news) };
    await expect(heartbeat(analyst(), { ...d, saveCheck: crash })).rejects.toThrow('killed');
    expect(journal).toHaveLength(1);
    expect(await heartbeat(analyst(), d)).toBe('quiet');
    expect(calls).toBe(1);
    expect(journal).toHaveLength(1);
    expect(activity.at(-1)).toMatchObject({ action: 'no_change', callsUsed: 0 });
    expect((saved.watch as { seenNewsUrls: string[] }).seenNewsUrls).toEqual(news.map((n) => n.url));
  });
  it('still reports what arrived after the crash', async () => {
    reply = { ok: true, text: entryJson };
    const d = { ...deps(), loadData: withNews(news.slice(0, 1)) };
    await expect(heartbeat(analyst(), { ...d, saveCheck: crash })).rejects.toThrow('killed');
    expect(await heartbeat(analyst(), { ...d, loadData: withNews(news) })).toBe('journaled');
    expect(journal).toHaveLength(2);
    expect(journal[1].title).toBe('Price jump');
    expect((journal[1] as { eventKeys?: string[] }).eventKeys).toEqual(['news:https://news.example/2']);
  });
});
