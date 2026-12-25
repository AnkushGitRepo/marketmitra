import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GRIDFS_USER_DATA, USER_DATA } from '@/lib/account/userDataRegistry';

const ME = 'user_me';
const OTHER = 'user_other';
type Doc = Record<string, unknown>;

const state = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, unknown>[]>,
  queries: [] as Array<{ name: string; filter: Record<string, unknown> }>,
  files: {} as Record<string, Uint8Array>,
  userId: 'user_me' as string | null,
  limit: { ok: true, limit: 0, remaining: 0, reset: 0 },
  limitCalls: [] as unknown[][],
  failing: '' as string,
}));

const at = (doc: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], doc);
const matches = (doc: unknown, filter: Record<string, unknown>): boolean =>
  Object.entries(filter).every(([path, want]) => {
    const got = at(doc, path);
    if (want && typeof want === 'object' && '$in' in want) return (want as { $in: unknown[] }).$in.includes(got);
    return got === want;
  });

vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: (name: string) => {
      const run = (filter: Record<string, unknown> = {}) => {
        state.queries.push({ name, filter });
        if (state.failing === name) throw new Error('boom');
        return (state.data[name] ?? []).filter((d) => matches(d, filter));
      };
      return {
        createIndex: async () => 'ok',
        createIndexes: async () => [],
        findOne: async (filter: Record<string, unknown>) => run(filter)[0] ?? null,
        find: (filter: Record<string, unknown>) => {
          let spec: Record<string, number> = {};
          let max = 0;
          const cursor = {
            sort: (s: Record<string, number>) => ((spec = s), cursor),
            limit: (n: number) => ((max = n), cursor),
            project: () => cursor,
            toArray: async () => {
              const rows = [...run(filter)].sort((a, b) => {
                for (const [k, dir] of Object.entries(spec)) {
                  const x = at(a, k) as number;
                  const y = at(b, k) as number;
                  if (x < y) return -dir;
                  if (x > y) return dir;
                }
                return 0;
              });
              return max ? rows.slice(0, max) : rows;
            },
          };
          return cursor;
        },
      };
    },
  }),
}));
vi.mock('@/lib/mitra-chat/gridFsFileStore', () => ({
  getFileStore: () => ({
    read: async (userId: string, id: string) => (userId === 'user_me' && state.files[id] ? { meta: {}, bytes: state.files[id] } : null),
  }),
}));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => state.userId }));
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: async (...args: unknown[]) => (state.limitCalls.push(args), state.limit),
  rateLimitResponse: () => new Response('{}', { status: 429 }),
}));

const { GET } = await import('./route');

const when = new Date('2026-12-01T00:00:00Z');
const oid = (s: string) => ({ toHexString: () => s, toString: () => s });
const request = () => new Request('http://localhost/api/settings/export');

/** One document carrying every kind of field that must never leave. */
function seedDoc(userId: string, marker: string): Doc {
  return {
    _id: oid(`${marker}-id`),
    userId,
    marker,
    symbol: marker,
    createdAt: when,
    updatedAt: when,
    at: when,
    ts: when,
    holdingId: marker,
    purchaseDate: '2026-01-01',
    lots: [],
    prefs: {},
    message: { id: `${marker}-m`, role: 'user', parts: [{ type: 'text', text: marker, output: { apiKey: 'LEAK', nested: [{ accessToken: 'LEAK' }] } }] },
    key: `${marker}-label`,
    hash: 'LEAK',
    inputHash: 'LEAK',
    encryptedKey: 'LEAK',
    maskedKey: 'LEAK',
    aiKeyEnc: 'LEAK',
    slackWebhookEnc: 'LEAK',
    telegramBotTokenEnc: 'LEAK',
    whatsappWebhookEnc: 'LEAK',
    customWebhookEnc: 'LEAK',
    sentKeys: ['LEAK'],
    keyClaims: [{ claim: marker }],
    lockedAt: when,
    leaseUntil: when,
    meta: { botToken: 'LEAK', webhookUrl: 'LEAK', clientSecret: 'LEAK' },
  };
}

function seed() {
  for (const name of Object.keys(USER_DATA)) state.data[name] = [seedDoc(ME, `mine-${name}`), seedDoc(OTHER, `OTHERS-${name}`)];
  // The non-secret-looking fields that sit beside credentials, which only an allow-list keeps out.
  for (const name of ['apiTokens', 'welcomeEmails', 'userSettings']) Object.assign(state.data[name]![0]!, { prefix: 'mm_pat_r_LEAK', lastError: 'LEAK', lastAlertEmail: { at: when, status: 'failed', detail: 'LEAK' } });
  state.data.mitraConversations = [
    { ...seedDoc(ME, 'mine-convo'), _id: oid('c1'), title: 'T', titleSource: 'user', messageCount: 1 },
    { ...seedDoc(OTHER, 'OTHERS-convo'), _id: oid('c2') },
  ];
  state.data.mitraMessages = [
    { ...seedDoc(ME, 'mine-msg'), conversationId: 'c1', seq: 0 },
    { ...seedDoc(OTHER, 'OTHERS-msg'), conversationId: 'c1', seq: 1 },
  ];
  state.data['mitraFiles.files'] = [
    { _id: oid('f1'), filename: 'mine.txt', length: 3, uploadDate: when, metadata: { userId: ME, conversationId: 'c1', mediaType: 'text/plain', kind: 'text' } },
    { _id: oid('f2'), filename: 'OTHERS.txt', length: 3, uploadDate: when, metadata: { userId: OTHER, conversationId: 'c2', mediaType: 'text/plain', kind: 'text' } },
  ];
  state.files = { f1: new TextEncoder().encode('abc'), f2: new TextEncoder().encode('zzz') };
}

function keysIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysIn);
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => [k, ...keysIn(v)]);
  return [];
}

const download = async () => {
  const res = await GET(request());
  const text = await res.text();
  return { res, text, doc: JSON.parse(text) as Record<string, unknown> };
};

beforeEach(() => {
  state.data = {};
  state.queries = [];
  state.files = {};
  state.userId = ME;
  state.failing = '';
  state.limit = { ok: true, limit: 0, remaining: 0, reset: 0 };
  state.limitCalls = [];
});

describe('GET /api/settings/export (#739)', () => {
  it('has a section for every exported registry entry and keeps the old top-level fields', async () => {
    seed();
    const { res, doc } = await download();
    expect(res.status).toBe(200);
    const fields = [...Object.values(USER_DATA), ...Object.values(GRIDFS_USER_DATA)].flatMap((e) => (e.disposition === 'exported' ? [e.field] : []));
    for (const field of fields) expect(doc, field).toHaveProperty(field);
    for (const old of ['app', 'version', 'exportedAt', 'note', 'holdings', 'notes', 'memories', 'experience', 'alerts', 'wishlists', 'tradeJournal', 'cash', 'bullion', 'purchaseDates', 'bookedGains', 'scenarios', 'purchaseLots', 'conviction', 'conversations', 'preferences']) expect(doc).toHaveProperty(old);
  });

  it('carries the user\'s rows from every exported collection', async () => {
    seed();
    const { doc } = await download();
    for (const [name, entry] of Object.entries(USER_DATA)) {
      if (entry.disposition !== 'exported') continue;
      const section = doc[entry.field];
      const empty = section === null || JSON.stringify(section) === '[]' || JSON.stringify(section) === '{}';
      expect(empty, `${name} -> ${entry.field}`).toBe(false);
    }
  });

  it('never has a key matching key|secret|token|hash|webhook, a userId, or a secret value, anywhere', async () => {
    seed();
    const { doc, text } = await download();
    expect(keysIn(doc).filter((k) => /key|secret|token|hash|webhook/i.test(k))).toEqual([]);
    expect(keysIn(doc)).not.toContain('userId');
    expect(text).not.toContain('LEAK');
  });

  it('never carries another user\'s data, and never queries without the caller\'s id', async () => {
    seed();
    const { text } = await download();
    expect(text).not.toContain('OTHERS');
    expect(state.queries.length).toBeGreaterThan(0);
    for (const q of state.queries) expect(q.filter.userId ?? q.filter['metadata.userId'], q.name).toBe(ME);
  });

  it('does not read the collections that hold secrets or derived data', async () => {
    seed();
    await download();
    const read = new Set(state.queries.map((q) => q.name));
    for (const [name, entry] of Object.entries(USER_DATA)) if (entry.disposition !== 'exported') expect(read.has(name), name).toBe(false);
  });

  it('includes uploaded files with their bytes', async () => {
    seed();
    const { doc } = await download();
    expect(doc.files).toEqual([expect.objectContaining({ id: 'f1', filename: 'mine.txt', conversationId: 'c1', data: Buffer.from('abc').toString('base64') })]);
  });

  it('is not pretty-printed', async () => {
    seed();
    expect((await download()).text).not.toContain('\n');
  });

  it('is valid JSON for an account with nothing', async () => {
    const { doc } = await download();
    expect(doc).toMatchObject({ holdings: [], conversations: [], files: [], settings: null });
  });

  it('streams a heavy account in pieces, without one query per conversation', async () => {
    const text = 'x'.repeat(20_000);
    state.data.mitraConversations = Array.from({ length: 200 }, (_, i) => ({ ...seedDoc(ME, 'mine'), _id: oid(`c${i}`), updatedAt: new Date(when.getTime() - i) }));
    state.data.mitraMessages = state.data.mitraConversations.flatMap((_, i) =>
      [0, 1].map((seq) => ({ userId: ME, conversationId: `c${i}`, seq, message: { id: '', role: 'user', parts: [{ type: 'text', text }] } }))
    );
    const res = await GET(request());
    const reader = res.body!.getReader();
    const sizes: number[] = [];
    const chunks: Uint8Array[] = [];
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      sizes.push(next.value.byteLength);
      chunks.push(next.value);
    }
    const doc = JSON.parse(Buffer.concat(chunks).toString()) as { conversations: Array<{ messages: Array<{ id: string }> }> };
    expect(sizes.reduce((a, b) => a + b, 0)).toBeGreaterThan(4_500_000);
    expect(Math.max(...sizes)).toBeLessThan(1_000_000);
    expect(res.headers.get('content-length')).toBeNull();
    expect(doc.conversations).toHaveLength(200);
    expect(doc.conversations[7]!.messages.map((m) => m.id)).toEqual(['c7-0', 'c7-1']);
    expect(state.queries.filter((q) => q.name === 'mitraMessages').length).toBeLessThanOrEqual(10);
  });

  it('limits exports per user', async () => {
    state.limit = { ok: false, limit: 5, remaining: 0, reset: Date.now() + 1000 };
    const res = await GET(request());
    expect(res.status).toBe(429);
    expect(state.limitCalls[0]!.slice(1)).toEqual(['export', { userId: ME }]);
    expect(state.queries).toHaveLength(0);
  });

  it('answers 401 without a session and spends no budget', async () => {
    state.userId = null;
    expect((await GET(request())).status).toBe(401);
    expect(state.limitCalls).toHaveLength(0);
  });

  it('answers 500 when a section cannot be read, rather than leaving it out', async () => {
    seed();
    state.failing = 'notifications';
    expect((await GET(request())).status).toBe(500);
  });

  it('breaks the download, not the format, when chat messages cannot be read midway', async () => {
    seed();
    state.failing = 'mitraMessages';
    const res = await GET(request());
    await expect(res.text()).rejects.toThrow();
  });
});
