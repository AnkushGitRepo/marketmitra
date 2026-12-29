import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addUserFact, emptyMemory, removeFact } from './memory';

// The user's edits and a running check write the same memory document; neither may overwrite the other (#748).
type Doc = Record<string, unknown>;
let doc: Doc | null = null;
/** Runs once, between a read and the write that follows it. */
let interfere: (() => void) | null = null;

vi.mock('@/lib/mongodb', () => ({
  getDb: async () => ({
    collection: () => ({
      findOne: async () => (doc ? { ...doc } : null),
      updateOne: async (f: Doc, u: { $set?: Doc; $setOnInsert?: Doc }, o?: { upsert?: boolean }) => {
        interfere?.();
        interfere = null;
        if (o?.upsert) {
          if (doc) return { matchedCount: 1, upsertedCount: 0 };
          doc = { ...u.$setOnInsert };
          return { matchedCount: 0, upsertedCount: 1 };
        }
        if (!doc || (doc.rev ?? null) !== f.rev) return { matchedCount: 0, upsertedCount: 0 };
        doc = { ...doc, ...u.$set };
        return { matchedCount: 1, upsertedCount: 0 };
      },
    }),
  }),
}));

const store = await import('./store');
const NOW = new Date('2026-12-29T10:00:00Z');
const facts = () => (doc?.facts as Array<{ fact: string }>).map((f) => f.fact);
const add = (text: string) => store.updateMemory('u1', 'acc', (m) => addUserFact(m, text, NOW));

beforeEach(() => {
  doc = null;
  interfere = null;
});

describe('updateMemory', () => {
  it('creates the memory, then adds to it', async () => {
    await add('one');
    await add('two');
    expect(facts()).toEqual(['one', 'two']);
  });
  it('applies the change again when another write got in first, including a removal that leaves updatedAt alone', async () => {
    await add('one');
    const id = (doc?.facts as Array<{ id: string }>)[0].id;
    interfere = () => void (doc = { ...doc, ...removeFact({ ...emptyMemory(), ...doc }, id), rev: (doc?.rev as number) + 1 });
    const { after } = await add('two');
    expect(facts()).toEqual(['two']);
    expect(after.facts).toHaveLength(1);
  });
  it('keeps both when two writers create the memory at once', async () => {
    interfere = () => void (doc = { ...addUserFact(emptyMemory(), 'theirs', NOW), rev: 1 });
    await add('mine');
    expect(facts()).toEqual(['theirs', 'mine']);
  });
  it('writes a memory saved before revisions existed', async () => {
    doc = { ...addUserFact(emptyMemory(), 'old', NOW) };
    await add('new');
    expect(facts()).toEqual(['old', 'new']);
    expect(doc?.rev).toBe(1);
  });
  it('writes nothing when the change changes nothing', async () => {
    await store.updateMemory('u1', 'ACC', (m) => m);
    expect(doc).toBeNull();
  });
  it('gives up with an error rather than overwrite a memory that keeps changing', async () => {
    await add('one');
    const keepChanging = () => {
      doc = { ...doc, rev: (doc?.rev as number) + 1 };
      queueMicrotask(() => void (interfere = keepChanging));
    };
    interfere = keepChanging;
    await expect(add('two')).rejects.toThrow(/kept changing/);
    expect(facts()).toEqual(['one']);
  });
});
