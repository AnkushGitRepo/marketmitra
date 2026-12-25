import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ErasureIncompleteError, ERASABLE_COLLECTIONS, eraseUserData, NOT_PER_USER_COLLECTIONS, RETIRED_COLLECTIONS } from './erasure';
import { GRIDFS_USER_DATA, USER_DATA } from './userDataRegistry';

const SRC = join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name) && !/ \d+\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

/** Every MongoDB collection name the app code opens, whether inline or through a named constant. */
function collectionsUsedInSource(): Set<string> {
  const found = new Set<string>();
  const inline = /collection(?:<[^>()]*>)?\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g;
  const constant = /\b[A-Z_]*COLLECTION[A-Z_]*\s*=\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g;
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const re of [inline, constant]) for (const m of text.matchAll(re)) found.add(m[1]!);
  }
  return found;
}

function fakeDb(counts: Record<string, number> = {}, failing: readonly string[] = [], gridFiles: Record<string, unknown[]> = {}) {
  const calls: Array<{ name: string; filter: unknown }> = [];
  const db = {
    collection: (name: string) => ({
      deleteMany: vi.fn(async (filter: unknown) => {
        calls.push({ name, filter });
        if (failing.includes(name)) throw new Error(`boom ${name}`);
        return { deletedCount: counts[name] ?? 0 };
      }),
      find: vi.fn(() => ({ toArray: async () => (gridFiles[name] ?? []) as unknown[] })),
    }),
  };
  return { db, calls };
}

describe('the erasure registry covers every collection in the app (#535)', () => {
  it('still erases collections that no code writes any more (ADR 0122)', () => {
    expect(ERASABLE_COLLECTIONS).toContain('agentRuns');
  });

  it('lists every collection the source opens, either as erased or as explicitly not per-user', () => {
    const accounted = new Set<string>([...ERASABLE_COLLECTIONS, ...Object.keys(NOT_PER_USER_COLLECTIONS)]);
    const unaccounted = [...collectionsUsedInSource()].filter((c) => !accounted.has(c)).sort();
    expect(
      unaccounted,
      `New collection(s) ${unaccounted.join(', ')}: add each to USER_DATA with an export disposition (it holds a userId; src/lib/account/userDataRegistry.ts) or to NOT_PER_USER_COLLECTIONS with a reason (src/lib/account/erasure.ts)`
    ).toEqual([]);
  });

  it('has no entry for a collection the source never opens (a typo would erase nothing)', () => {
    const used = collectionsUsedInSource();
    const dead = [...ERASABLE_COLLECTIONS, ...Object.keys(NOT_PER_USER_COLLECTIONS)].filter((c) => !used.has(c) && !RETIRED_COLLECTIONS.includes(c));
    expect(dead).toEqual([]);
  });

  it('never lists a collection as both erased and not per-user', () => {
    expect(ERASABLE_COLLECTIONS.filter((c) => c in NOT_PER_USER_COLLECTIONS)).toEqual([]);
  });

  it('gives a reason for every collection it leaves alone', () => {
    for (const [name, reason] of Object.entries(NOT_PER_USER_COLLECTIONS)) expect(reason.length, name).toBeGreaterThan(10);
  });

  it('erases the data that matters most', () => {
    for (const c of ['holdings', 'userAiKeys', 'apiTokens', 'userNotes', 'mitraMessages', 'mitraMemories', 'alerts', 'stockAnalysts', 'userSettings', 'chunks']) {
      expect(ERASABLE_COLLECTIONS, c).toContain(c);
    }
  });
});

describe('every per-user collection says what the data export does with it (#739)', () => {
  it('gives each a disposition, with the export field or the reason it is left out', () => {
    for (const [name, entry] of Object.entries({ ...USER_DATA, ...GRIDFS_USER_DATA })) {
      expect(['exported', 'secret', 'derived', 'operational'], name).toContain(entry.disposition);
      if (entry.disposition === 'exported') expect(entry.field, name).toMatch(/^[a-zA-Z]+$/);
      else expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });

  it('never names an export field so that it looks like a secret', () => {
    const fields = Object.values({ ...USER_DATA, ...GRIDFS_USER_DATA }).flatMap((e) => (e.disposition === 'exported' ? [e.field] : []));
    expect(fields.filter((f) => /key|secret|token|hash|webhook/i.test(f))).toEqual([]);
  });

  it('erases exactly the registered collections', () => {
    expect([...ERASABLE_COLLECTIONS].sort()).toEqual(Object.keys(USER_DATA).sort());
  });
});

describe('eraseUserData', () => {
  it('deletes only this user\'s documents from every registered collection', async () => {
    const { db, calls } = fakeDb();
    await eraseUserData(db as never, 'user_123');
    const perUser = calls.filter((c) => !c.name.startsWith('mitraFiles.'));
    expect(perUser.map((c) => c.name).sort()).toEqual([...ERASABLE_COLLECTIONS].sort());
    for (const call of perUser) expect(call.filter).toEqual({ userId: 'user_123' });
  });

  it('reports counts per collection and a total, and nothing else', async () => {
    const { db } = fakeDb({ holdings: 13, userNotes: 2, alerts: 4 });
    const report = await eraseUserData(db as never, 'user_123');
    expect(report.total).toBe(19);
    expect(report.collections).toMatchObject({ holdings: 13, userNotes: 2, alerts: 4 });
    expect(Object.keys(report).sort()).toEqual(['collections', 'total']);
  });

  it('refuses an empty or whitespace user id, so a bug can never delete everyone\'s data', async () => {
    const { db, calls } = fakeDb();
    for (const bad of ['', '   ', undefined as unknown as string, null as unknown as string]) {
      await expect(eraseUserData(db as never, bad)).rejects.toThrow(/user id/i);
    }
    expect(calls).toHaveLength(0);
  });

  it('keeps going when one collection fails, then reports exactly which ones did, so nothing is silently skipped', async () => {
    const { db, calls } = fakeDb({}, ['alerts', 'userNotes']);
    const err = await eraseUserData(db as never, 'user_123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErasureIncompleteError);
    expect([...(err as ErasureIncompleteError).failed].sort()).toEqual(['alerts', 'userNotes']);
    expect(calls.filter((c) => !c.name.startsWith('mitraFiles.')).map((c) => c.name).sort()).toEqual([...ERASABLE_COLLECTIONS].sort()); // every one was still attempted
  });

  it('is safe to run twice (a retry after a partial failure deletes the rest)', async () => {
    const { db } = fakeDb();
    await eraseUserData(db as never, 'user_123');
    await expect(eraseUserData(db as never, 'user_123')).resolves.toMatchObject({ total: 0 });
  });
});

describe('uploaded chat files (GridFS bucket mitraFiles)', () => {
  const ids = [{ _id: 'f1' }, { _id: 'f2' }];

  it('deletes the user\'s file chunks and file records, and counts them', async () => {
    const { db, calls } = fakeDb({ 'mitraFiles.files': 2 }, [], { 'mitraFiles.files': ids });
    const report = await eraseUserData(db as never, 'user_123');
    const chunks = calls.find((c) => c.name === 'mitraFiles.chunks');
    const files = calls.find((c) => c.name === 'mitraFiles.files');
    expect(chunks?.filter).toEqual({ files_id: { $in: ['f1', 'f2'] } });
    expect(files?.filter).toEqual({ _id: { $in: ['f1', 'f2'] } });
    expect(report.collections['mitraFiles.files']).toBe(2);
  });

  it('touches nothing when the user has no files', async () => {
    const { db, calls } = fakeDb();
    await eraseUserData(db as never, 'user_123');
    expect(calls.some((c) => c.name.startsWith('mitraFiles.'))).toBe(false);
  });

  it('reports the bucket as failed (so the deletion is retried) when its chunks cannot be removed', async () => {
    const { db } = fakeDb({}, ['mitraFiles.chunks'], { 'mitraFiles.files': ids });
    const err = await eraseUserData(db as never, 'user_123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErasureIncompleteError);
    expect((err as ErasureIncompleteError).failed).toEqual(['mitraFiles.files']);
  });
});
