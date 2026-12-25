import { describe, expect, it } from 'vitest';
import { agoLabel, kindLabel, statusView, briefAskPrompt, withoutSymbol, staleValuationNote } from './format';

const NOW = new Date('2026-11-11T12:00:00Z');

describe('agoLabel', () => {
  it('reads like a person would say it', () => {
    expect(agoLabel('2026-11-11T11:59:40Z', NOW)).toBe('just now');
    expect(agoLabel('2026-11-11T11:48:00Z', NOW)).toBe('12m ago');
    expect(agoLabel('2026-11-11T09:00:00Z', NOW)).toBe('3h ago');
    expect(agoLabel('2026-11-09T12:00:00Z', NOW)).toBe('2d ago');
  });
  it('says "not yet" for no date and never shows a negative age', () => {
    expect(agoLabel(null, NOW)).toBe('not yet');
    expect(agoLabel('2026-11-11T12:05:00Z', NOW)).toBe('just now');
  });
});

describe('statusView', () => {
  it('maps each status to a label and tone', () => {
    expect(statusView('active', null)).toEqual({ label: 'Vigilant', tone: 'good' });
    expect(statusView('initializing', null)).toEqual({ label: 'Building dossier', tone: 'wait' });
    expect(statusView('paused', null)).toEqual({ label: 'Paused', tone: 'muted' });
    expect(statusView('error', 'bad key')).toEqual({ label: 'Needs attention', tone: 'bad' });
  });
  it('calls out a missing key while the dossier waits', () => {
    expect(statusView('initializing', 'Waiting for an AI key. Add one in Settings.')).toEqual({ label: 'Needs an AI key', tone: 'bad' });
  });
});

describe('kindLabel', () => {
  it('names every journal kind', () => {
    expect(kindLabel('earnings')).toBe('Results');
    expect(kindLabel('initiation')).toBe('Initiation');
    expect(kindLabel('range')).toBe('52-week range');
  });
});

describe('briefAskPrompt', () => {
  it('quotes the brief item and asks what is driving it and whether the thesis holds', () => {
    expect(briefAskPrompt('LAURUSLABS moved -8.4% to ₹812')).toBe('This was in my morning brief: "LAURUSLABS moved -8.4% to ₹812". Based on your dossier and recent journal, what is driving it, and does it affect the thesis?');
  });
});

describe('withoutSymbol (#617)', () => {
  it('drops a leading ticker from a headline that is printed beside the ticker', () => {
    expect(withoutSymbol('PNB Drops 4.5% to ₹142', 'PNB')).toBe('Drops 4.5% to ₹142');
    expect(withoutSymbol('ACC Touches Near 52-Week Low', 'ACC')).toBe('Touches Near 52-Week Low');
    expect(withoutSymbol('pnb: falls 3%', 'PNB')).toBe('Falls 3%');
    expect(withoutSymbol('Thesis check: ROCE below 10%', 'ACC')).toBe('Thesis check: ROCE below 10%');
  });
  it('leaves a headline alone when the symbol only starts a longer word or is the whole title', () => {
    expect(withoutSymbol('PNBX Drops', 'PNB')).toBe('PNBX Drops');
    expect(withoutSymbol('PNB', 'PNB')).toBe('PNB');
  });
});

describe('staleValuationNote', () => {
  it('says nothing for a dossier written in the last day', () => {
    expect(staleValuationNote('2026-11-11T03:00:00Z', NOW, '70.7x')).toBeNull();
  });
  it('dates an older write-up and quotes the live P/E so two numbers are never both presented as current', () => {
    expect(staleValuationNote('2026-11-04T09:00:00Z', NOW, '70.7x')).toBe(
      'Valuation figures in this write-up are as of 4 Nov. The live P/E now is 70.7x.',
    );
  });
  it('points at the key tiles when no live P/E is available', () => {
    expect(staleValuationNote('2026-11-04T09:00:00Z', NOW, null)).toBe(
      'Valuation figures in this write-up are as of 4 Nov. Check the key figures above for live ones.',
    );
    expect(staleValuationNote('2026-11-04T09:00:00Z', NOW, '—')).toBe(
      'Valuation figures in this write-up are as of 4 Nov. Check the key figures above for live ones.',
    );
  });
  it('says nothing without a written date or with an unreadable one', () => {
    expect(staleValuationNote(null, NOW, '70.7x')).toBeNull();
    expect(staleValuationNote('not a date', NOW, '70.7x')).toBeNull();
  });
});

describe('sourceHost and istDate (#747)', () => {
  it('shows the host of a source link and never throws on a malformed one', async () => {
    const { sourceHost } = await import('./format');
    expect(sourceHost('https://www.example.com/a?b=1')).toBe('example.com');
    expect(sourceHost('not a url')).toBe('not a url');
  });
  it('dates an entry on the India calendar day, not the UTC day', async () => {
    const { istDate } = await import('./format');
    expect(istDate('2026-12-24T20:30:00.000Z')).toBe('2026-12-25');
    expect(istDate('2026-12-25T02:00:00.000Z')).toBe('2026-12-25');
    expect(istDate('garbage-value')).toBe('garbage-va');
  });
});
