import { describe, expect, it } from 'vitest';
import { MAX_TITLE } from '@/lib/notes/limits';
import { COMPANY_CHAPTERS, DISCLAIMER, pendingChapter } from './chapters';
import { partialReport } from './partial';
import { EMPTY_REPORT, type ReportState } from './stream';

const NOW = new Date('2026-12-31T10:00:00Z');
const state: ReportState = {
  ...EMPTY_REPORT,
  symbol: 'TCS',
  name: 'Tata Consultancy Services',
  order: COMPANY_CHAPTERS.map((c) => c.id),
  chapters: {
    overview: { ...pendingChapter('overview'), status: 'ready', prose: 'Services at scale.' },
    financials: pendingChapter('financials'),
  },
};

describe('partialReport (#745)', () => {
  it('builds a saveable report from the chapters that arrived, and marks the rest as not written', () => {
    const out = partialReport(state, 'company', NOW)!;
    expect(out.chapters).toHaveLength(COMPANY_CHAPTERS.length);
    expect(out.chapters.map((c) => c.status)).toEqual(['ready', ...Array(8).fill('failed')]);
    expect(out.content).toMatch(/^\*This report was cut off before it finished/);
    expect(out.content).toContain('Services at scale.');
    expect(out.content).toContain('This chapter could not be written: The report was cut off');
    expect(out.content.endsWith(DISCLAIMER)).toBe(true);
    expect(out.generatedAt).toBe(NOW.toISOString());
    expect(out.note).toMatchObject({ symbol: 'TCS', tickers: ['TCS'] });
    expect(out.note.title).toMatch(/\(incomplete\)$/);
  });
  it('files a comparison under each symbol and a portfolio under none', () => {
    expect(partialReport({ ...state, symbol: 'TCS vs INFY', name: 'TCS vs INFY' }, 'compare', NOW)!.note.tickers).toEqual(['TCS', 'INFY']);
    expect(partialReport(state, 'portfolio', NOW)!.note.tickers).toEqual([]);
    expect(partialReport(state, 'sector', NOW)!.note.symbol).toBeNull();
  });
  it('keeps a long title within the note limit', () => {
    expect(partialReport({ ...state, name: 'n'.repeat(300) }, 'sector', NOW)!.note.title.length).toBeLessThanOrEqual(MAX_TITLE);
  });
  it('is nothing before a chapter is written, or once the report finished', () => {
    expect(partialReport({ ...state, chapters: { financials: pendingChapter('financials') } }, 'company', NOW)).toBeNull();
    expect(partialReport(EMPTY_REPORT, 'company', NOW)).toBeNull();
    expect(partialReport({ ...state, done: { type: 'done', model: 'm', generatedAt: '', content: '', note: { title: '', symbol: null, tickers: [] } } }, 'company', NOW)).toBeNull();
  });
});
