// What caused a breached thesis criterion, so the dossier can show it instead of just "BREACHED" (#617). Pure.

import type { StockSignals } from '@/lib/stock/signals';
import { describeCriterion, formatMetric, metricLabel, noRatioReason, readMetric } from './criteria';
import type { ThesisCriterion } from './types';

export interface EvidenceHeadline {
  title: string;
  source: string;
  url: string;
}

export interface BreachEvidence {
  /** "Share of negative headlines is 40% against a limit of 25%." */
  summary: string;
  /** For a headline-based criterion, the newest negative headlines (at most three); empty for the others. */
  headlines: EvidenceHeadline[];
}

export interface NewsLike {
  title: string;
  url: string;
  source: string;
  published_at: string;
  sentiment: 'positive' | 'neutral' | 'negative';
}

const MAX_HEADLINES = 3;

export function breachEvidence(c: ThesisCriterion, signals: StockSignals, news: readonly NewsLike[]): BreachEvidence {
  const noRatio = noRatioReason(signals, c);
  if (noRatio) return { summary: noRatio, headlines: [] };
  const value = readMetric(signals, c.metric);
  if (value === null) return { summary: `${describeCriterion(c)}: the figure cannot be read right now.`, headlines: [] };
  const summary = `${metricLabel(c.metric)} is ${formatMetric(c.metric, value)} against a limit of ${formatMetric(c.metric, c.threshold)}.`;
  if (c.metric !== 'negativeNewsPct') return { summary, headlines: [] };
  const headlines = news
    .filter((n) => n.sentiment === 'negative')
    .sort((a, b) => b.published_at.localeCompare(a.published_at))
    .slice(0, MAX_HEADLINES)
    .map((n) => ({ title: n.title, source: n.source, url: n.url }));
  return { summary, headlines };
}
