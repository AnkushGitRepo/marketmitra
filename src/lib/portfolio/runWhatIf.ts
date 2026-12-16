// A what-if against the user's own holdings and cash: used by POST /api/what-if/simulate and Mitra. Reads only.

import { totalCash } from '@/lib/cash/schema';
import { listCash } from '@/lib/cash/store';
import { getEnrichedHoldings } from '@/lib/dashboard/enrichedHoldings';
import { simulateWhatIf, type WhatIfLeg, type WhatIfResult } from './rebalance';

export async function runWhatIf(userId: string, legs: readonly WhatIfLeg[]): Promise<WhatIfResult> {
  const [holdings, cash] = await Promise.all([getEnrichedHoldings(userId), listCash(userId)]);
  return simulateWhatIf(holdings, totalCash(cash), legs);
}
