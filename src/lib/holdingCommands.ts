// The one way a holding is changed (#679): POST/PATCH/DELETE /api/holdings, import confirm and Mitra's proposal card (which
// calls those routes) all get the same side effects from here. The store (holdings.ts) only reads and writes.
//
// Side effects run in `after()`, so the platform keeps the function alive until they finish instead of dropping them once
// the response is sent. That also means these commands must be called from inside a request. Every effect handles its own
// errors: the holding is already saved, and none of them may fail the write.

import { after } from 'next/server';
import { addHolding, deleteHolding, updateHolding, type Holding } from '@/lib/holdings';
import { createGuardrailAlertsForHolding } from '@/lib/alerts/guardrails';
import { resyncUserHoldings } from '@/lib/rag/userSync';
import { autoSpawnForHolding } from '@/lib/analysts/spawn';
import { recordHoldingEvent } from '@/lib/tradeJournal/record';
import { listLots } from '@/lib/tax/lotStore';
import { checkLots } from '@/lib/tax/lots';

interface CommandOptions {
  /** False when a batch calls scheduleHoldingsResync once at its end instead. */
  readonly resync?: boolean;
}

interface JournalOptions extends CommandOptions {
  readonly reason?: string | null;
}

interface SellOptions extends JournalOptions {
  readonly salePrice?: number | null;
}

const state = (h: Holding) => ({ quantity: h.quantity, avgPrice: h.avgPrice });

/** Re-embeds the user's holdings for Mitra's retrieval (ADR 0020). */
export function scheduleHoldingsResync(userId: string): void {
  after(() => resyncUserHoldings(userId));
}

export async function createHolding(
  userId: string,
  input: { symbol: string; quantity: number; avgPrice: number },
  { reason, resync = true }: JournalOptions = {}
): Promise<Holding> {
  const holding = await addHolding(userId, input);
  // Default guardrail alerts first (ADR 0030), so the journal snapshot (#412) sees them.
  after(async () => {
    await createGuardrailAlertsForHolding(userId, holding.symbol);
    await recordHoldingEvent(userId, holding.symbol, null, state(holding), reason);
  });
  if (resync) scheduleHoldingsResync(userId);
  // Analyst Desk (ADR 0058): a new holding gets its own analyst; the cron builds the dossier.
  after(() => autoSpawnForHolding(userId, holding.symbol));
  return holding;
}

export interface ChangedHolding extends Holding {
  /** The saved purchase lots (#414) no longer add up to the holding, so the tax view treats it as one purchase. */
  readonly lotsStale: boolean;
}

/** The lots are the user's own records, so a change never edits or removes them; it only says they need a look. */
async function lotsAreStale(userId: string, holding: Holding): Promise<boolean> {
  try {
    const status = checkLots(holding, (await listLots(userId))[holding.id] ?? []);
    return status === 'quantity_mismatch' || status === 'cost_mismatch';
  } catch (err) {
    // The change is already saved; the Tax page checks the lots again on its own.
    console.error('[holdings] could not check lots', err);
    return false;
  }
}

/** Null when the holding does not exist or is not this user's. */
export async function changeHolding(
  userId: string,
  id: string,
  input: { quantity: number; avgPrice: number },
  { reason, salePrice, resync = true }: SellOptions = {}
): Promise<ChangedHolding | null> {
  const changed = await updateHolding(userId, id, input);
  if (!changed) return null;
  const { holding, previous } = changed;
  after(() => recordHoldingEvent(userId, holding.symbol, state(previous), state(holding), reason, salePrice));
  if (resync) scheduleHoldingsResync(userId);
  return { ...holding, lotsStale: await lotsAreStale(userId, holding) };
}

/** False when there was no such holding of this user's. */
export async function removeHolding(userId: string, id: string, { reason, salePrice, resync = true }: SellOptions = {}): Promise<boolean> {
  const removed = await deleteHolding(userId, id);
  if (!removed) return false;
  after(() => recordHoldingEvent(userId, removed.symbol, state(removed), null, reason, salePrice));
  if (resync) scheduleHoldingsResync(userId);
  return true;
}
