// Turns a morning brief into the input of the designed email (#619). Pure.

import type { MorningBriefEmailInput, BriefEmailItem } from '@/emails/emails';
import { kindLabel, withoutSymbol } from './format';
import type { Dispatch, DispatchItem, Position } from './dispatch';

const inr = (n: number): string => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** "average cost ₹120.5, 17.8% above it": neutral words, never a prompt to act. */
export function positionLine(p: Position | undefined): string {
  if (!p) return '';
  const pct = Math.abs(p.pnlPct);
  return `average cost ${inr(p.avgPrice)}, ${pct}% ${p.pnlPct >= 0 ? 'above' : 'below'} it`;
}

const dateLabel = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const toEmailItem = (i: DispatchItem): BriefEmailItem => ({
  symbol: i.symbol,
  kind: kindLabel(i.kind),
  headline: withoutSymbol(i.title, i.symbol),
  narrative: i.body ?? null,
  weight: i.weightPct === null ? null : `${i.weightPct}% of your portfolio`,
  position: positionLine(i.position) || null,
  question: i.question ?? null,
  sourceUrl: i.sourceUrl ?? null,
});

export type BriefEmailData = Omit<MorningBriefEmailInput, 'appUrl'>;

/** The brief as plain data, to ride on a notification; the app URL is added when it is rendered. */
export function dispatchToEmailData(d: Dispatch): BriefEmailData {
  return { dateLabel: dateLabel(d.day), summary: d.pulse, attention: d.attention.map(toEmailItem), catalysts: d.catalysts.map(toEmailItem), quiet: d.quiet.map((q) => q.symbol) };
}

export function dispatchToEmailInput(d: Dispatch, appUrl: string): MorningBriefEmailInput {
  return { ...dispatchToEmailData(d), appUrl };
}
