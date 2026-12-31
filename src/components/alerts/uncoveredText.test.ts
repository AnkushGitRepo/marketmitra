import { describe, expect, it } from 'vitest';
import { buttonLabel, explanation, headline, limitNote, resultLines, unpriceableNote } from './uncoveredText';

const coverage = { symbols: ['TCS'], unpriceable: [], trailPct: 10, drawdownPct: 15, windowSessions: 4, roomFor: 50, maxAlerts: 100 };
const result = { added: [], partial: [], failed: [], overLimit: [], unpriceable: [], alertsCreated: 0 };

describe('uncovered holdings wording', () => {
  it('counts holdings', () => {
    expect(headline(1)).toBe('1 holding has no alert for a price fall');
    expect(headline(3)).toBe('3 holdings have no alert for a price fall');
  });

  it('says what will be created, and that it can notify again', () => {
    const text = explanation(coverage);
    expect(text).toContain('10%');
    expect(text).toContain('15%');
    expect(text).toContain('again');
    expect(text).not.toMatch(/protect|safe|should/i);
  });

  it('labels the button with the number it will really add', () => {
    expect(buttonLabel({ ...coverage, symbols: ['A', 'B', 'C'] })).toBe('Add 6 alerts');
    expect(buttonLabel({ ...coverage, symbols: ['A', 'B', 'C'], roomFor: 1 })).toBe('Add 2 alerts');
  });

  it('mentions the limit only when it bites', () => {
    expect(limitNote(coverage)).toBeNull();
    expect(limitNote({ ...coverage, roomFor: 0 })).toContain('100');
    expect(limitNote({ ...coverage, symbols: ['A', 'B'], roomFor: 1 })).toContain('only the first 1');
  });

  it('names unpriceable holdings', () => {
    expect(unpriceableNote([])).toBeNull();
    expect(unpriceableNote(['ABC'])).toBe('No price is available for ABC, so no alert can be added for it.');
  });

  it('reports every outcome', () => {
    expect(resultLines(result)).toEqual(['Nothing was added. Those holdings already have an alert for a price fall.']);
    const lines = resultLines({ added: ['A'], partial: ['B'], failed: ['C'], overLimit: ['D'], unpriceable: ['E'], alertsCreated: 3 });
    expect(lines).toHaveLength(5);
    expect(lines[0]).toBe('Added 2 alerts each for A.');
    expect(resultLines({ ...result, failed: ['C'] })).toEqual(['Nothing was added for C because something went wrong. Try again.']);
  });
});
