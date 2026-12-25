// One paid run per user and symbol at a time, across the sweep, "Analyze now" and every server instance, so the same stock cannot
// spend the user's AI key twice (ADR 0062, #748). The claim is a lease on the analyst's record, so a run that dies frees itself.

import { claimAnalyst, releaseAnalyst } from './store';

export type Release = () => Promise<void>;

/** The release for a claim this call now holds, or null when another run holds it. */
export async function tryClaimAnalyst(userId: string, symbol: string): Promise<Release | null> {
  const until = await claimAnalyst(userId, symbol, new Date());
  // A release that fails is left to expire: it must not turn a finished run into an error.
  return until ? () => releaseAnalyst(userId, symbol, until).catch(() => undefined) : null;
}
