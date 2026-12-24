// The `chunks` collection — the retrieval corpus for Phase 10 (ADR 0020).
//
// One document per embedded window. Two logical partitions, distinguished
// by `userId`:
//   - shared public corpus  → userId: null  (news, filings; indexed once)
//   - per-user private layer → userId: "<id>" (holdings, notes, chat)
// Every retrieval query reads `{ userId: null } ∪ { userId: <caller> }`, so
// nothing user-specific is ever visible to another user.
//
// This module owns the schema, the write path, and index setup. The read
// path (vector search) lives in `retrieve.ts`.

import { createHash } from 'node:crypto';
import type { AnyBulkWriteOperation } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import { EMBED_DIM } from './embed';

export type ChunkDocType = 'news' | 'filing' | 'note' | 'holdings' | 'chat';

export interface ChunkDoc {
  /** Stable id of the parent document this window came from — an article
   *  URL, `filing:<symbol>:<period>`, `note:<id>`, `holdings:<userId>`,
   *  `chat:<userId>`. `(source, chunkIndex)` is unique. */
  source: string;
  chunkIndex: number;
  text: string;
  /** Unit-normalised embedding, `EMBED_DIM` floats. */
  vector: number[];
  docType: ChunkDocType;
  /** null = shared public corpus; a Clerk user id = that user's private layer. */
  userId: string | null;
  /** Uppercase NSE symbol when the parent is stock-scoped, else null. */
  symbol: string | null;
  /** Clickable origin when there is one (article link, filing PDF). */
  sourceUrl: string | null;
  /** Headline / filing title / note title — carried for citation. */
  title: string | null;
  /** sha256(source ∥ chunkIndex ∥ text), 32 hex chars — change detection. */
  hash: string;
  /** Publication / as-of time, for recency filters and sort. */
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Fields that identify *what* is being indexed, minus the derived/text bits. */
export interface ChunkMeta {
  docType: ChunkDocType;
  userId: string | null;
  symbol?: string | null;
  sourceUrl?: string | null;
  title?: string | null;
  publishedAt?: Date | null;
}

export const CHUNKS_COLLECTION = 'chunks';
export const VECTOR_INDEX_NAME = 'chunks_vector';

export async function chunksCollection() {
  const db = await getDb();
  return db.collection<ChunkDoc>(CHUNKS_COLLECTION);
}

/** Content hash for one window — dedupe key so re-indexing an unchanged
 *  source is a no-op. */
export function chunkHash(source: string, chunkIndex: number, text: string): string {
  return createHash('sha256').update(`${source} ${chunkIndex} ${text}`).digest('hex').slice(0, 32);
}

/** True when `source` already holds exactly these window texts (same hashes), so the caller can skip embedding them. */
export async function sourceMatchesWindows(source: string, texts: readonly string[]): Promise<boolean> {
  const col = await chunksCollection();
  const existing = await col.find({ source }, { projection: { chunkIndex: 1, hash: 1, _id: 0 } }).toArray();
  if (existing.length !== texts.length) return false;
  const byIndex = new Map(existing.map((e) => [e.chunkIndex, e.hash]));
  return texts.every((text, i) => byIndex.get(i) === chunkHash(source, i, text));
}

export interface ReplaceSourceResult {
  /** false when the stored windows already match (nothing written). */
  changed: boolean;
  written: number;
  pruned: number;
}

/**
 * Make the stored windows for `source` exactly `windows` (in order).
 * Upserts by `(source, chunkIndex)` and prunes any trailing windows from a
 * previous, longer version — no empty-state window where a delete-then-
 * insert would leave one. A byte-identical re-index writes nothing.
 */
export async function replaceSourceChunks(
  source: string,
  meta: ChunkMeta,
  windows: { chunkIndex: number; text: string; vector: number[] }[]
): Promise<ReplaceSourceResult> {
  const col = await chunksCollection();
  const now = new Date();

  const incoming = windows.map((w) => ({
    ...w,
    hash: chunkHash(source, w.chunkIndex, w.text),
  }));

  const existing = await col
    .find({ source }, { projection: { chunkIndex: 1, hash: 1, _id: 0 } })
    .toArray();
  const existingByIndex = new Map(existing.map((e) => [e.chunkIndex, e.hash]));

  const unchanged =
    existing.length === incoming.length &&
    incoming.every((w) => existingByIndex.get(w.chunkIndex) === w.hash);
  if (unchanged) return { changed: false, written: 0, pruned: 0 };

  const ops: AnyBulkWriteOperation<ChunkDoc>[] = incoming.map((w) => ({
    updateOne: {
      filter: { source, chunkIndex: w.chunkIndex },
      update: {
        $set: {
          text: w.text,
          vector: w.vector,
          hash: w.hash,
          docType: meta.docType,
          userId: meta.userId,
          symbol: meta.symbol ?? null,
          sourceUrl: meta.sourceUrl ?? null,
          title: meta.title ?? null,
          publishedAt: meta.publishedAt ?? null,
          updatedAt: now,
        },
        $setOnInsert: { source, chunkIndex: w.chunkIndex, createdAt: now },
      },
      upsert: true,
    },
  }));
  if (ops.length > 0) await col.bulkWrite(ops, { ordered: false });

  const prune = await col.deleteMany({ source, chunkIndex: { $gte: incoming.length } });

  return { changed: true, written: incoming.length, pruned: prune.deletedCount ?? 0 };
}

/** Drop every window for a source (a deleted note, a retracted article). */
export async function deleteSourceChunks(source: string): Promise<number> {
  const col = await chunksCollection();
  const res = await col.deleteMany({ source });
  return res.deletedCount ?? 0;
}

/** Drop a user's entire private layer (account deletion, "forget me"). */
export async function deleteUserChunks(userId: string): Promise<number> {
  const col = await chunksCollection();
  const res = await col.deleteMany({ userId });
  return res.deletedCount ?? 0;
}

export interface EnsureIndexesResult {
  /** Scalar indexes are always ensured. The vector index needs Atlas. */
  vectorIndex: 'created' | 'exists' | 'unavailable';
  detail?: string;
}

/**
 * Idempotently create the collection's indexes. Safe to call on every
 * indexer run. The vector index uses Atlas Search (`createSearchIndex`);
 * on a plain MongoDB that call is unsupported — caught and reported as
 * `unavailable`, and retrieval will fall back to prompt-stuffing.
 */
export async function ensureChunksIndexes(): Promise<EnsureIndexesResult> {
  const col = await chunksCollection();

  await col.createIndexes([
    { key: { source: 1, chunkIndex: 1 }, name: 'source_chunk', unique: true },
    { key: { hash: 1 }, name: 'hash' },
    { key: { userId: 1, docType: 1 }, name: 'user_type' },
    { key: { publishedAt: -1 }, name: 'published_desc' },
  ]);

  try {
    const existing = await col.listSearchIndexes().toArray();
    if (existing.some((i) => i.name === VECTOR_INDEX_NAME)) {
      return { vectorIndex: 'exists' };
    }
    await col.createSearchIndex({
      name: VECTOR_INDEX_NAME,
      type: 'vectorSearch',
      definition: {
        fields: [
          { type: 'vector', path: 'vector', numDimensions: EMBED_DIM, similarity: 'dotProduct' },
          { type: 'filter', path: 'userId' },
          { type: 'filter', path: 'docType' },
          { type: 'filter', path: 'symbol' },
        ],
      },
    });
    return { vectorIndex: 'created' };
  } catch (err) {
    return {
      vectorIndex: 'unavailable',
      detail: err instanceof Error ? err.message : 'search indexes not supported',
    };
  }
}
