// Corpus indexer for Phase 10 (ADR 0020) — builds the *shared* public
// retrieval corpus (`userId: null`). Runs as a scheduled job
// (`POST /api/cron/index-corpus`), never inline in a user request.
//
// This module owns the news path. Filing (annual-report / DRHP) indexing
// is layered on separately; it reuses `indexTextDocument` here.

import { getDocuments } from '@/lib/dashboard/fundamentalsApi';
import { getNewsOrNull, type NewsItem } from '@/lib/dashboard/newsApi';
import { chunkText, type Chunk } from './chunk';
import {
  chunksCollection,
  ensureChunksIndexes,
  replaceSourceChunks,
  sourceMatchesWindows,
  type ChunkMeta,
  type EnsureIndexesResult,
} from './chunks';
import { embedBatch } from './embed';
import { readPdfText } from './pdfTextClient';
import { rememberUnreadable, wasUnreadable } from './unreadableFilings';

/** Cap the windows embedded for one document so a 400-page DRHP can't blow
 *  a single cron run's time budget. */
const MAX_WINDOWS_PER_DOC = 400;
const EMBED_BATCH = 32;

/** Regulator notices stay retrievable as long as the data service keeps them (`REGULATOR_RETENTION_DAYS`). */
const REGULATOR_RETENTION_DAYS = 180;
/** A link on the site of one of the data service's regulator feeds (`app/ingestion/regulators.py`). Their chunks are
 *  `news` like any other, so the link is what tells them apart, for stored chunks too. */
const REGULATOR_URL = /^https?:\/\/([a-z0-9-]+\.)*(rbi\.org\.in|trai\.gov\.in|sebi\.gov\.in)(:\d+)?\//i;

interface NewsCutoffs {
  news: Date;
  regulator: Date;
}

/** After this many PDFs from one host fail in a row, the run stops asking that
 *  host. BSE refuses the data service's downloads, so every filing there fails (#996). */
const MAX_HOST_FAILURES = 3;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Symbols whose annual-report filings feed the shared corpus. Overridable
 *  with `RAG_FILING_SYMBOLS` (comma-separated). A small default set that
 *  the indexer churns through a few at a time. */
const DEFAULT_FILING_SYMBOLS = [
  'RELIANCE',
  'TCS',
  'HDFCBANK',
  'INFY',
  'ICICIBANK',
  'BHARTIARTL',
  'SBIN',
  'LT',
  'ITC',
  'HINDUNILVR',
];

function filingSymbols(override?: string[]): string[] {
  if (override && override.length > 0) return override.map((s) => s.toUpperCase());
  const env = process.env.RAG_FILING_SYMBOLS;
  if (env) {
    return env
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  }
  return DEFAULT_FILING_SYMBOLS;
}

export interface IndexCorpusOptions {
  /** How many recent news items to (re)consider per run. Default 150. */
  newsLimit?: number;
  /** Prune news chunks whose publishedAt is older than this. Default 45. */
  newsRetentionDays?: number;
  /** Restrict/override the filing symbol set for this run. */
  filingSymbols?: string[];
  /** Max annual-report PDFs to fetch + embed per run (they're large). Default 3. */
  maxFilings?: number;
  /** Cap pages pulled from each filing PDF. Default 120. */
  filingMaxPages?: number;
  now?: Date;
}

export interface IndexCorpusResult {
  vectorIndex: EnsureIndexesResult['vectorIndex'];
  news: { seen: number; changed: number; pruned: number };
  filings: { seen: number; indexed: number; skipped: number };
  errors: string[];
}

interface PendingDocument {
  source: string;
  meta: ChunkMeta;
  windows: Chunk[];
}

interface PreparedDocument {
  windows: number;
  /** Null when there is nothing to embed. */
  pending: PendingDocument | null;
}

/** Chunk a document and drop the ones that need no embedding. */
async function prepareDocument(source: string, meta: ChunkMeta, text: string): Promise<PreparedDocument> {
  const windows = chunkText(text).slice(0, MAX_WINDOWS_PER_DOC);
  if (windows.length === 0) {
    // Nothing extractable — drop any stale chunks for this source.
    await replaceSourceChunks(source, meta, []);
    return { windows: 0, pending: null };
  }

  // Embedding is the expensive part: an unchanged source (most news items on most runs) is skipped before it.
  const unchanged = await sourceMatchesWindows(source, windows.map((w) => w.text));
  return { windows: windows.length, pending: unchanged ? null : { source, meta, windows } };
}

async function embedWindows(texts: string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    vectors.push(...(await embedBatch(texts.slice(i, i + EMBED_BATCH))));
  }
  return vectors;
}

async function storeDocument({ source, meta, windows }: PendingDocument, vectors: number[][]): Promise<boolean> {
  const res = await replaceSourceChunks(
    source,
    meta,
    windows.map((w, i) => ({ chunkIndex: w.index, text: w.text, vector: vectors[i] }))
  );
  return res.changed;
}

/** Embed `windows` (in batches) and upsert them as the chunks for `source`. */
export async function indexTextDocument(
  source: string,
  meta: ChunkMeta,
  text: string
): Promise<{ changed: boolean; windows: number }> {
  const { windows, pending } = await prepareDocument(source, meta, text);
  if (!pending) return { changed: false, windows };

  const vectors = await embedWindows(pending.windows.map((w) => w.text));
  return { changed: await storeDocument(pending, vectors), windows };
}

/** Group documents so that each group fills one embedding request. A document is never split across groups. */
function groupForEmbedding(docs: PendingDocument[]): PendingDocument[][] {
  return docs.reduce<PendingDocument[][]>((groups, doc) => {
    const last = groups.at(-1);
    const size = last?.reduce((n, d) => n + d.windows.length, 0) ?? 0;
    if (last && size + doc.windows.length <= EMBED_BATCH) return [...groups.slice(0, -1), [...last, doc]];
    return [...groups, [doc]];
  }, []);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'failed';
}

/** Index news with as few `/embed` requests as possible: one per item ran into the data service's rate limit (#995). */
async function indexNews(items: NewsItem[], cutoffs: NewsCutoffs): Promise<{ changed: number; errors: string[] }> {
  const errors: string[] = [];
  const pending: PendingDocument[] = [];
  let changed = 0;

  for (const item of items) {
    if (!item.url || !newsText(item)) continue;
    const meta = newsMeta(item);
    // Older than retention: this run's prune would delete it, and the next run would embed it again.
    const cutoff = REGULATOR_URL.test(item.url) ? cutoffs.regulator : cutoffs.news;
    if (meta.publishedAt && meta.publishedAt < cutoff) continue;
    try {
      const prepared = await prepareDocument(item.url, meta, newsText(item));
      if (prepared.pending) pending.push(prepared.pending);
    } catch (err) {
      errors.push(`news ${item.url}: ${errorText(err)}`);
    }
  }

  for (const group of groupForEmbedding(pending)) {
    let vectors: number[][];
    try {
      vectors = await embedWindows(group.flatMap((d) => d.windows.map((w) => w.text)));
    } catch (err) {
      errors.push(`news batch of ${group.length} from ${group[0].source}: ${errorText(err)}`);
      continue;
    }
    let offset = 0;
    for (const doc of group) {
      try {
        if (await storeDocument(doc, vectors.slice(offset, offset + doc.windows.length))) changed += 1;
      } catch (err) {
        errors.push(`news ${doc.source}: ${errorText(err)}`);
      }
      offset += doc.windows.length;
    }
  }

  return { changed, errors };
}

function newsText(item: NewsItem): string {
  return [item.title, item.summary].filter((s): s is string => Boolean(s && s.trim())).join('\n\n');
}

function newsMeta(item: NewsItem): ChunkMeta {
  const published = new Date(item.published_at);
  return {
    docType: 'news',
    userId: null,
    symbol: item.symbols[0]?.toUpperCase() ?? null,
    sourceUrl: item.url,
    title: item.title,
    publishedAt: Number.isNaN(published.getTime()) ? null : published,
  };
}

/** The fundamentals-api `/news` route caps `limit` at 50, so pull in
 *  pages and follow `next_cursor` up to `total`. `unreachable` when a page could not be read: that is not "no news". */
async function fetchRecentNews(total: number): Promise<{ items: NewsItem[]; unreachable: boolean }> {
  const PAGE = 50;
  const items: NewsItem[] = [];
  let cursor: string | null | undefined;
  while (items.length < total) {
    const page = await getNewsOrNull({ limit: Math.min(PAGE, total - items.length), cursor, includeRegulatory: true });
    if (!page) return { items, unreachable: true };
    items.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor || page.items.length === 0) break;
  }
  return { items, unreachable: false };
}

async function pruneOldNews(cutoffs: NewsCutoffs): Promise<number> {
  const col = await chunksCollection();
  const news = await col.deleteMany({ docType: 'news', publishedAt: { $lt: cutoffs.news }, sourceUrl: { $not: REGULATOR_URL } });
  const notices = await col.deleteMany({ docType: 'news', publishedAt: { $lt: cutoffs.regulator }, sourceUrl: REGULATOR_URL });
  return (news.deletedCount ?? 0) + (notices.deletedCount ?? 0);
}

/** An annual-report filing already indexed at this exact period_end needs
 *  no re-fetch — the PDF is immutable once filed. */
async function filingAlreadyIndexed(source: string, periodEnd: Date | null): Promise<boolean> {
  const col = await chunksCollection();
  const query = periodEnd ? { source, publishedAt: periodEnd } : { source };
  return (await col.findOne(query, { projection: { _id: 1 } })) !== null;
}

interface FilingsRun {
  seen: number;
  indexed: number;
  skipped: number;
  errors: string[];
}

/** The same list begun one place further on each day: reports that can never be read would otherwise hold the same
 * places at the front for good, and after three in a row their host is not asked again that run (#996). */
function startingAtToday(symbols: readonly string[], now: Date): string[] {
  const start = symbols.length > 0 ? Math.floor(now.getTime() / 86_400_000) % symbols.length : 0;
  return [...symbols.slice(start), ...symbols.slice(0, start)];
}

/** The memory only saves requests, so a failure to use it is recorded and the run goes on. */
async function remembered<T>(run: FilingsRun, fallback: T, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (err) {
    run.errors.push(`filings: unreadable-document memory failed: ${errorText(err)}`);
    return fallback;
  }
}

async function indexFilings(
  symbols: string[],
  maxFilings: number,
  maxPages: number,
  now: Date
): Promise<FilingsRun> {
  const run: FilingsRun = { seen: 0, indexed: 0, skipped: 0, errors: [] };
  const failuresInARow = new Map<string, number>();

  for (const symbol of symbols) {
    if (run.indexed >= maxFilings) break;

    let docs;
    try {
      docs = await getDocuments(symbol);
    } catch (err) {
      run.errors.push(`filings ${symbol}: ${err instanceof Error ? err.message : 'list failed'}`);
      continue;
    }
    const annualReports = (docs ?? []).filter((d) =>
      d.document_type.toLowerCase().includes('annual')
    );
    // Newest period first.
    annualReports.sort((a, b) => (a.period_end ?? '').localeCompare(b.period_end ?? '')).reverse();

    for (const doc of annualReports.slice(0, 1)) {
      if (run.indexed >= maxFilings) break;
      run.seen += 1;

      const source = `filing:${symbol}:${doc.url}`;
      const periodEnd = doc.period_end ? new Date(doc.period_end) : null;
      const validPeriod = periodEnd && !Number.isNaN(periodEnd.getTime()) ? periodEnd : null;

      if (await filingAlreadyIndexed(source, validPeriod)) {
        run.skipped += 1;
        continue;
      }

      // Not counted against the host: its other documents still get their turn.
      if (await remembered(run, false, () => wasUnreadable(doc.url, now))) {
        run.skipped += 1;
        continue;
      }

      const host = hostOf(doc.url);
      const failures = failuresInARow.get(host) ?? 0;
      if (failures >= MAX_HOST_FAILURES) {
        run.skipped += 1;
        continue;
      }

      try {
        const read = await readPdfText(doc.url, { maxPages });
        if (read.status !== 'ok') {
          run.skipped += 1;
          if (read.status === 'unreadable') await remembered(run, undefined, () => rememberUnreadable(doc.url, now));
          failuresInARow.set(host, failures + 1);
          if (failures + 1 === MAX_HOST_FAILURES) {
            run.errors.push(`filings: ${MAX_HOST_FAILURES} PDFs in a row from ${host} gave no text, not asking it again this run`);
          }
          continue;
        }
        failuresInARow.delete(host);
        const meta: ChunkMeta = {
          docType: 'filing',
          userId: null,
          symbol,
          sourceUrl: doc.url,
          title: doc.title,
          publishedAt: validPeriod,
        };
        const res = await indexTextDocument(source, meta, read.pdf.text);
        if (res.windows > 0) run.indexed += 1;
        else run.skipped += 1;
      } catch (err) {
        run.errors.push(`filing ${source}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }
  }

  return run;
}

export async function indexCorpus(options: IndexCorpusOptions = {}): Promise<IndexCorpusResult> {
  const now = options.now ?? new Date();
  const newsLimit = options.newsLimit ?? 150;
  const retentionDays = options.newsRetentionDays ?? 45;
  const errors: string[] = [];

  const indexes = await ensureChunksIndexes();
  if (indexes.vectorIndex === 'unavailable' && indexes.detail) {
    errors.push(`vector index unavailable: ${indexes.detail}`);
  }

  const { items: newsItems, unreachable } = await fetchRecentNews(newsLimit);
  if (unreachable) errors.push('news: the data service did not answer');
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const cutoffs = { news: daysAgo(retentionDays), regulator: daysAgo(REGULATOR_RETENTION_DAYS) };
  const news = await indexNews(newsItems, cutoffs);
  errors.push(...news.errors);

  let pruned = 0;
  try {
    pruned = await pruneOldNews(cutoffs);
  } catch (err) {
    errors.push(`prune: ${err instanceof Error ? err.message : 'failed'}`);
  }

  const filings = await indexFilings(
    startingAtToday(filingSymbols(options.filingSymbols), now),
    options.maxFilings ?? 3,
    options.filingMaxPages ?? 120,
    now
  );
  errors.push(...filings.errors);

  return {
    vectorIndex: indexes.vectorIndex,
    news: { seen: newsItems.length, changed: news.changed, pruned },
    filings: { seen: filings.seen, indexed: filings.indexed, skipped: filings.skipped },
    errors,
  };
}
