// Builds the Analyst Desk roster for the /agents page and GET /api/analysts (#133), so the two cannot drift apart.

import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { getQuotes } from '@/lib/dashboard/quotes';
import { getPreferences } from '@/lib/preferences/store';
import { dailyAiCap } from './capConfig';
import type { DeskData, RosterQuote } from './desk';
import { listHoldings } from '@/lib/holdings';
import { describeCriterion } from './criteria';
import { DISPATCH_WINDOW_MS, portfolioWeights } from './dispatch';
import type { JournalEntry } from './types';
import { keyAwareNote } from './keyNote';
import { countEvents, getUsage, latestEntries, listAnalysts, recentActivity, recentEntries } from './store';

/** Live prices are a nicety: if the quote source is down the cards simply show no price. */
async function quotesBySymbol(symbols: readonly string[]): Promise<Record<string, RosterQuote>> {
  if (symbols.length === 0) return {};
  try {
    const quotes = await getQuotes([...symbols]);
    return Object.fromEntries(quotes.map((q) => [q.symbol.toUpperCase(), { price: q.price, changePct: Number.isFinite(q.changePct) ? q.changePct : null }]));
  } catch {
    return {};
  }
}

/** Each holding's share of the portfolio, from the quotes already fetched for the cards. Empty when holdings or prices cannot be read. */
async function weightsOf(userId: string, quotes: Readonly<Record<string, RosterQuote>>): Promise<Record<string, number>> {
  try {
    const holdings = await listHoldings(userId);
    return portfolioWeights(holdings, Object.fromEntries(Object.entries(quotes).map(([symbol, q]) => [symbol, q.price])));
  } catch {
    return {};
  }
}

export async function loadDeskData(userId: string): Promise<DeskData> {
  const records = await listAnalysts(userId);
  const symbols = records.map((r) => r.symbol);
  const now = new Date();
  const [latest, counts, usage, prefs, quotes, entries, hasAiKey] = await Promise.all([
    latestEntries(userId, symbols),
    countEvents(userId, symbols),
    getUsage(userId),
    getPreferences(userId),
    quotesBySymbol(symbols),
    recentEntries(userId, new Date(now.getTime() - DISPATCH_WINDOW_MS)),
    resolveHasAiKey(getUserAiConfig(userId)),
  ]);
  const activity = await recentActivity(userId, new Date(now.getTime() - DISPATCH_WINDOW_MS)).catch(() => []);
  const weights = await weightsOf(userId, quotes);
  // The same entries the morning brief reads, grouped by holding, so the desk and the brief count alike.
  const recent = new Map<string, JournalEntry[]>();
  for (const e of entries) if (e.kind !== 'initiation') recent.set(e.symbol, [...(recent.get(e.symbol) ?? []), e]);
  return {
    auto: prefs.agents.auto,
    usage: { used: usage.count, cap: dailyAiCap() },
    activity,
    hasAiKey,
    analysts: records.map((r) => ({
      symbol: r.symbol,
      source: r.source,
      status: r.status,
      statusNote: keyAwareNote({ status: r.status, hasDossier: r.dossier !== null, statusNote: r.statusNote }, hasAiKey),
      hasDossier: r.dossier !== null,
      summary: r.dossier?.summary ?? null,
      createdAt: r.createdAt.toISOString(),
      lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
      latest: latest[r.symbol] ?? null,
      eventCount: counts[r.symbol] ?? 0,
      quote: quotes[r.symbol] ?? null,
      recent: recent.get(r.symbol) ?? [],
      weightPct: weights[r.symbol] ?? null,
      breaches: (r.criteria ?? []).filter((c) => c.enabled && c.breached).map(describeCriterion),
    })),
  };
}
