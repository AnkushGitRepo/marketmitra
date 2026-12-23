import { describe, expect, it } from 'vitest';
import { buildMitraSummaryInput, weekWindow, type MitraWeek } from './mitraSummary';

const NOW = new Date('2026-12-21T03:00:00Z'); // Monday 21 Dec 2026, 08:30 IST

describe('weekWindow', () => {
  it('covers the seven India days before today and names them', () => {
    const w = weekWindow(NOW);
    expect(w.label).toBe('14–20 Dec');
    expect(w.since.toISOString()).toBe('2026-12-13T18:30:00.000Z'); // 14 Dec 00:00 IST
    expect(w.until.toISOString()).toBe('2026-12-20T18:30:00.000Z'); // 21 Dec 00:00 IST
  });

  it('is keyed by the Monday that starts the week the email goes out in', () => {
    expect(weekWindow(NOW).key).toBe('2026-12-21');
    expect(weekWindow(new Date('2026-12-23T03:00:00Z')).key).toBe('2026-12-21');
    expect(weekWindow(new Date('2026-12-27T20:00:00Z')).key).toBe('2026-12-28'); // Sunday evening UTC is Monday in India
  });

  it('names both months when the week crosses one', () => {
    expect(weekWindow(new Date('2027-01-04T03:00:00Z')).label).toBe('28 Dec – 3 Jan');
  });
});

const week: MitraWeek = {
  questions: 3,
  recentQuestions: [
    { text: 'How is my portfolio doing today?', at: new Date('2026-12-15T05:00:00Z') },
    { text: 'Compare two banks on margins', at: new Date('2026-12-17T05:00:00Z') },
  ],
  alertsTriggered: 2,
  holdings: 13,
  watchlistSymbols: 6,
};
const base = { week, now: NOW, appUrl: 'https://app.example', firstName: 'Priya', unsubscribeUrl: 'u', contactLine: 'c' };

describe('buildMitraSummaryInput', () => {
  it('carries the counts, the week label and the latest questions with their weekday', () => {
    const input = buildMitraSummaryInput(base)!;
    expect(input).toMatchObject({ periodLabel: '14–20 Dec', firstName: 'Priya', questionsCount: 3, alertsTriggered: 2, holdingsCount: 13, watchlistCount: 6 });
    expect(input.questions).toEqual([
      { text: 'How is my portfolio doing today?', askedAt: 'Tue', url: 'https://app.example/mitra' },
      { text: 'Compare two banks on margins', askedAt: 'Thu', url: 'https://app.example/mitra' },
    ]);
  });

  it('is null for a quiet week, so nobody gets an email of zeros', () => {
    expect(buildMitraSummaryInput({ ...base, week: { ...week, questions: 0, recentQuestions: [], alertsTriggered: 0 } })).toBeNull();
  });

  it('still goes out when only an alert fired', () => {
    expect(buildMitraSummaryInput({ ...base, week: { ...week, questions: 0, recentQuestions: [] } })).not.toBeNull();
  });

  it('shortens a long question', () => {
    const long = 'x'.repeat(300);
    const input = buildMitraSummaryInput({ ...base, week: { ...week, recentQuestions: [{ text: long, at: new Date('2026-12-15T05:00:00Z') }] } })!;
    expect(input.questions[0].text.length).toBeLessThanOrEqual(121);
  });
});
