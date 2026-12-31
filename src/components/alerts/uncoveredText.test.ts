import { describe, expect, it } from 'vitest';
import { buttonLabel, explanation, headline, limitNote, resultLines, stillMatches, uncheckableNote, unpriceableNote } from './uncoveredText';

const coverage = {
  symbols: ['TCS'],
  unpriceable: [],
  trailOnly: [],
  trailPct: 10,
  drawdownPct: 15,
  windowSessions: 4,
  roomFor: 1,
  alertsToAdd: 2,
  maxAlerts: 100,
  uncheckableDrawdown: [],
};
const result = { added: [], trailOnly: [], partial: [], failed: [], overLimit: [], unpriceable: [], alertsCreated: 0 };
const three = { ...coverage, symbols: ['A', 'B', 'C'], roomFor: 3, alertsToAdd: 6 };

describe('uncovered holdings wording', () => {
  it('says which drawdown alerts cannot be checked', () => {
    expect(uncheckableNote([])).toBeNull();
    expect(uncheckableNote(['GOLDBEES'])).toBe(
      'The drawdown watch on GOLDBEES cannot be checked, so it will not notify you: there is no daily price history for it. It has not been changed or removed.'
    );
    expect(uncheckableNote(['GOLDBEES', 'SILVERBEES'])).toContain('watches on GOLDBEES, SILVERBEES cannot be checked, so they will not notify you');
  });

  it('counts holdings', () => {
    expect(headline(1)).toBe('1 holding has no alert for a price fall');
    expect(headline(3)).toBe('3 holdings have no alert for a price fall');
  });

  it('says what will be created, and that it can notify again', () => {
    const text = explanation(coverage);
    expect(text).toContain('two alerts for each.');
    expect(text).toContain('10%');
    expect(text).toContain('15%');
    expect(text).toContain('again');
    expect(text).not.toMatch(/protect|safe|should/i);
  });

  it('says which holdings get only one alert, and why', () => {
    expect(explanation({ ...three, trailOnly: ['B'], alertsToAdd: 5 })).toContain(
      'B gets only the first of these: there is no daily price history for it, so the second could never notify you.'
    );
    const only = explanation({ ...coverage, trailOnly: ['TCS'], alertsToAdd: 1 });
    expect(only).toContain('one alert for each');
    expect(only).toContain('no daily price history');
    expect(only).not.toContain('15%');
  });

  it('does not say "for each" when only some fit', () => {
    const some = { ...three, roomFor: 2, alertsToAdd: 4 };
    expect(explanation(some)).toContain('two alerts for each of the first 2 holdings.');
    expect(limitNote(some)).toBe('You can keep up to 100 alerts, so there is no room for the rest.');
  });

  it('labels the button with the number it will really add', () => {
    expect(buttonLabel(three)).toBe('Add 6 alerts');
    expect(buttonLabel({ ...coverage, alertsToAdd: 1 })).toBe('Add 1 alert');
  });

  it('mentions the limit only when it bites', () => {
    expect(limitNote(coverage)).toBeNull();
    expect(limitNote({ ...coverage, roomFor: 0, alertsToAdd: 0 })).toContain('no room for more');
  });

  it('names unpriceable holdings', () => {
    expect(unpriceableNote([])).toBeNull();
    expect(unpriceableNote(['ABC'])).toBe('No price is available for ABC, so no alert can be added for it.');
  });

  it('reports every outcome', () => {
    expect(resultLines(result, false)).toEqual(['Nothing was added. Those holdings already have an alert for a price fall.']);
    const lines = resultLines({ added: ['A'], trailOnly: ['F'], partial: ['B'], failed: ['C'], overLimit: ['D'], unpriceable: ['E'], alertsCreated: 4 }, false);
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe('Added 2 alerts each for A.');
    expect(lines[1]).toBe('Added 1 alert each for F, which has no daily price history.');
  });

  it('does not send the reader to the page they are on', () => {
    const partial = { ...result, partial: ['B'] };
    expect(resultLines(partial, false)[0]).toContain('on the Alerts page');
    expect(resultLines(partial, true)[0]).not.toContain('Alerts page');
  });
});

describe('stillMatches', () => {
  const done = { ...result, added: ['A'], trailOnly: ['F'], failed: ['C'], alertsCreated: 3 };

  it('holds while what was added stays covered and what failed stays listed', () => {
    expect(stillMatches(done, { ...coverage, symbols: ['C'] })).toBe(true);
  });

  it('is stale once something added is listed again, or something failed no longer is', () => {
    expect(stillMatches(done, { ...coverage, symbols: ['A', 'C'] })).toBe(false);
    expect(stillMatches(done, { ...coverage, symbols: ['F', 'C'] })).toBe(false);
    expect(stillMatches(done, { ...coverage, symbols: [] })).toBe(false);
  });
});
