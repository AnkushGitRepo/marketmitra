import type { MitraSummaryEmailInput } from '@/emails/emails';
import { indiaDay } from './digest';

// The weekly Mitra summary: what the user asked Mitra and what fired in the seven India days before the email goes out
// (ADR 0115, #649). Pure: the counts and the clock are passed in; mitraStats.ts reads them from the database.

const IST = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MAX_QUESTIONS = 3;
const MAX_QUESTION_CHARS = 120;

export interface MitraWeek {
  readonly questions: number;
  /** The most recent questions in the window, newest last or first; the builder sorts them. */
  readonly recentQuestions: readonly { readonly text: string; readonly at: Date }[];
  readonly alertsTriggered: number;
  readonly holdings: number;
  /** Symbols across all the user's watchlists. */
  readonly watchlistSymbols: number;
}

const midnightIst = (key: string): Date => new Date(new Date(`${key}T00:00:00Z`).getTime() - IST_OFFSET_MS);
const fmt = (d: Date, opts: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: IST }).format(d);

export function weekWindow(now: Date): { since: Date; until: Date; label: string; key: string } {
  const today = indiaDay(now);
  const until = midnightIst(today.key);
  const since = new Date(until.getTime() - 7 * DAY_MS);
  const lastDay = new Date(until.getTime() - DAY_MS);
  const sameMonth = fmt(since, { month: 'short' }) === fmt(lastDay, { month: 'short' });
  const label = sameMonth
    ? `${fmt(since, { day: 'numeric' })}–${fmt(lastDay, { day: 'numeric', month: 'short' })}`
    : `${fmt(since, { day: 'numeric', month: 'short' })} – ${fmt(lastDay, { day: 'numeric', month: 'short' })}`;
  // The Monday of the week this email goes out in: step back from today to Monday (weekday 1).
  const sinceMonday = (today.weekday + 6) % 7;
  const monday = new Date(new Date(`${today.key}T00:00:00Z`).getTime() - sinceMonday * DAY_MS);
  return { since, until, label, key: monday.toISOString().slice(0, 10) };
}

export interface MitraSummarySource {
  readonly week: MitraWeek;
  readonly now: Date;
  readonly appUrl: string;
  readonly firstName: string | null;
  readonly unsubscribeUrl: string;
  readonly contactLine: string | undefined;
}

const clip = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= MAX_QUESTION_CHARS ? one : `${one.slice(0, MAX_QUESTION_CHARS).trimEnd()}…`;
};

/** Null for a quiet week (no question and no alert), so nobody gets an email of zeros. */
export function buildMitraSummaryInput(s: MitraSummarySource): MitraSummaryEmailInput | null {
  if (s.week.questions === 0 && s.week.alertsTriggered === 0) return null;
  const questions = [...s.week.recentQuestions]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(-MAX_QUESTIONS)
    .map((q) => ({ text: clip(q.text), askedAt: fmt(q.at, { weekday: 'short' }), url: `${s.appUrl}/mitra` }));
  return {
    appUrl: s.appUrl,
    contactLine: s.contactLine,
    unsubscribeUrl: s.unsubscribeUrl,
    periodLabel: weekWindow(s.now).label,
    firstName: s.firstName,
    questionsCount: s.week.questions,
    alertsTriggered: s.week.alertsTriggered,
    holdingsCount: s.week.holdings,
    watchlistCount: s.week.watchlistSymbols,
    questions,
  };
}
