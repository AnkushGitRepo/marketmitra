// Plain-words labels for the analyst roster and journal (#128). Pure.

import type { AnalystStatus, JournalKind } from './types';

export function agoLabel(iso: string | null, now: Date): string {
  if (!iso) return 'not yet';
  const mins = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const DAY_MS = 86_400_000;
const NO_LIVE_VALUE = '—';

/**
 * A line to show above an analyst's write-up once it is more than a day old: its valuation figures (P/E and so on) were true on the
 * day it was written, not today, so the page must not show them next to the live P/E as if both were current (#635). Null when the
 * write-up is fresh or has no readable date.
 */
export function staleValuationNote(writtenAt: string | null, now: Date, livePeLabel: string | null): string | null {
  if (!writtenAt) return null;
  const written = new Date(writtenAt);
  if (Number.isNaN(written.getTime()) || now.getTime() - written.getTime() < DAY_MS) return null;
  const day = written.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const live = livePeLabel && livePeLabel !== NO_LIVE_VALUE ? `The live P/E now is ${livePeLabel}.` : 'Check the key figures above for live ones.';
  return `Valuation figures in this write-up are as of ${day}. ${live}`;
}

export type StatusTone = 'good' | 'wait' | 'muted' | 'bad';

export function statusView(status: AnalystStatus, note: string | null): { label: string; tone: StatusTone } {
  switch (status) {
    case 'active':
      return { label: 'Vigilant', tone: 'good' };
    case 'initializing':
      return /AI key/i.test(note ?? '') ? { label: 'Needs an AI key', tone: 'bad' } : { label: 'Building dossier', tone: 'wait' };
    case 'paused':
      return { label: 'Paused', tone: 'muted' };
    case 'error':
      return { label: 'Needs attention', tone: 'bad' };
  }
}

const KIND_LABEL: Record<JournalKind, string> = {
  initiation: 'Initiation',
  price: 'Price',
  volume: 'Volume',
  range: '52-week range',
  news: 'News',
  filing: 'Filing',
  earnings: 'Results',
  thesis: 'Thesis review',
};

export const kindLabel = (kind: JournalKind): string => KIND_LABEL[kind];

/** The question the brief's "Ask the analyst" button puts in the chat box: the item in the user's own words, ready to send. */
export const briefAskPrompt = (title: string): string => `This was in my morning brief: "${title}". Based on your dossier and recent journal, what is driving it, and does it affect the thesis?`;

const OPEN_QUESTION: Record<JournalKind, string> = {
  initiation: 'What does the first dossier say the thesis rests on?',
  price: 'Was the move driven by news about the company, or by the market as a whole?',
  volume: 'Did a filing, deal or news item explain the unusual volume?',
  range: 'Is the move at the 52-week range backed by results or news, or by price alone?',
  news: 'Is the report confirmed by the company or an exchange filing?',
  filing: 'Which point in the dossier does this filing confirm or challenge?',
  earnings: 'Is this quarter\u2019s change in sales and profit a one-off, or does it continue a trend?',
  thesis: 'Has the figure that crossed its limit recovered, and does the dossier still hold?',
};

/** A neutral question to check next for an event of this kind. Factual, never a prompt to buy, sell or hold. */
export const openQuestion = (kind: JournalKind): string => OPEN_QUESTION[kind];

/**
 * A headline without its leading ticker, for places that already print the ticker beside it ("PNB" then "PNB Drops 4.5%" read as "PNB PNB Drops 4.5%").
 * Stored titles are never changed. A title that is only the ticker, or whose first word merely starts with it, is kept.
 */
export function withoutSymbol(title: string, symbol: string): string {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^\\s*${escaped}\\b[\\s:,\\-\u2013\u2014]+(?=\\S)`, 'i').exec(title);
  if (!m) return title;
  const rest = title.slice(m[0].length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** The host of a stored source link for display; the link text itself when it cannot be parsed, never a throw that blanks a panel. */
export function sourceHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** A stored ISO timestamp as an India calendar date (YYYY-MM-DD), not the UTC date. */
export function istDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
