// Turns extracted + matched holdings into the create-vs-update diff the
// preview UI shows (ADR 0022, part C). Pure orchestration — the actual
// matching lives in `match.ts`; this just adds "does the user already
// hold this symbol" on top.

import { randomUUID } from 'node:crypto';
import { listHoldings } from '@/lib/holdings';
import { mapWithConcurrency } from '@/lib/net/mapWithConcurrency';
import { matchHolding, type MatchResult } from './match';
import { mergeBySymbol } from './merge';
import type { ExtractedHolding, ProposedChange } from './types';

/** A row asks the data service one search, then up to three more at once, so this keeps about a dozen open at most. */
const ROWS_AT_ONCE = 3;
/** No new lookups this long after the request began: one already running can take 15 s more, inside the 60 s limit. */
const LOOKUP_BUDGET_MS = 35_000;

async function matchAll(extracted: readonly ExtractedHolding[], startedAt: number): Promise<MatchResult[]> {
  const deadline = startedAt + LOOKUP_BUDGET_MS;
  return mapWithConcurrency(extracted, ROWS_AT_ONCE, async (item) =>
    Date.now() < deadline
      ? matchHolding(item)
      : { matchStatus: 'unavailable', matchedSymbol: null, matchedName: null, candidates: [] }
  );
}

export async function buildProposedChanges(
  userId: string,
  extracted: ExtractedHolding[],
  startedAt: number = Date.now()
): Promise<ProposedChange[]> {
  const [existing, matches] = await Promise.all([
    listHoldings(userId),
    matchAll(extracted, startedAt),
  ]);
  const existingBySymbol = new Map(existing.map((h) => [h.symbol, h]));

  const rows = mergeBySymbol(
    extracted.map((item, i) => ({ item, match: matches[i]! })),
    (r) => r.match.matchedSymbol,
    (r) => ({ quantity: r.item.quantity, avgPrice: r.item.avgPrice }),
    (r, amounts) => ({ ...r, item: { ...r.item, ...amounts } })
  );

  return rows.map(({ item, match }) => {
    const existingHolding = match.matchedSymbol ? existingBySymbol.get(match.matchedSymbol) : undefined;
    return {
      tempId: randomUUID(),
      extracted: item,
      matchStatus: match.matchStatus,
      matchedSymbol: match.matchedSymbol,
      matchedName: match.matchedName,
      candidates: match.candidates,
      action: existingHolding ? 'update' : 'create',
      existingHoldingId: existingHolding ? existingHolding.id : null,
      before: existingHolding ? { quantity: existingHolding.quantity, avgPrice: existingHolding.avgPrice } : null,
      after: { quantity: item.quantity, avgPrice: item.avgPrice },
    };
  });
}
