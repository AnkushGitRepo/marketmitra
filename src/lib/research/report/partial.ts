// A report that stopped before it finished (#745), put together on the page from the chapters that did arrive, so it can still be
// saved and exported. Pure: the clock is passed in.

import { MAX_TITLE } from '@/lib/notes/limits';
import { suggestNote, type SavedSubject, type SuggestedNote } from '../saveNote';
import { chaptersToMarkdown, DISCLAIMER, pendingChapter, type ReportChapter } from './chapters';
import type { ExportMeta } from './export/meta';
import type { ReportState } from './stream';

export interface PartialReport {
  /** Every announced chapter; one that did not arrive is marked as not written. */
  readonly chapters: readonly ReportChapter[];
  readonly content: string;
  readonly generatedAt: string;
  /** The model is named only by the closing event, which never came. */
  readonly model: string;
  readonly note: SuggestedNote;
}

const MODEL = 'model not recorded';
const CUT_OFF = 'The report was cut off before this chapter was written.';
const WARNING = '*This report was cut off before it finished. Chapters that are missing say so.*';
const SUFFIX = ' (incomplete)';

function subjectOf(kind: NonNullable<ExportMeta['kind']>, symbol: string, name: string): SavedSubject {
  if (kind === 'sector') return { type: 'theme', text: name };
  if (kind === 'portfolio') return { type: 'portfolio' };
  if (kind === 'compare') return { type: 'comparison', symbols: symbol.split(' vs ') };
  return { type: 'company', symbol, name };
}

/** Null when there is nothing worth keeping (no chapter was written) or the report did finish. */
export function partialReport(state: ReportState, kind: NonNullable<ExportMeta['kind']>, now: Date): PartialReport | null {
  const { symbol, name, order, done } = state;
  if (done || !symbol || !name || !order.some((id) => state.chapters[id]?.status === 'ready')) return null;
  const chapters = order.map((id): ReportChapter => {
    const chapter = state.chapters[id] ?? pendingChapter(id);
    return chapter.status === 'pending' ? { ...chapter, status: 'failed', note: CUT_OFF } : chapter;
  });
  const generatedAt = now.toISOString();
  const note = suggestNote(subjectOf(kind, symbol, name), generatedAt);
  return {
    chapters,
    content: `${WARNING}\n\n${chaptersToMarkdown(chapters)}\n\n${DISCLAIMER}`,
    generatedAt,
    model: MODEL,
    note: { ...note, title: `${note.title.slice(0, MAX_TITLE - SUFFIX.length)}${SUFFIX}` },
  };
}
