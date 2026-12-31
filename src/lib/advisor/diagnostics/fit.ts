import { canonicalSector, isExcludedSector } from '@/lib/funds/sectorNames';
import type { HoldingLike } from '@/lib/portfolio/portfolioMetrics';
import type { Limits } from './profiles';
import { holdingValue } from '@/lib/portfolio/valuation';

export type CheckStatus = 'pass' | 'fail' | 'unknown';

export interface FitCheck {
  readonly id: 'exclusion' | 'stock-limit' | 'sector-limit' | 'overlap';
  readonly label: string;
  /** A few words with the key figure, for compact display. */
  readonly chip: string;
  readonly status: CheckStatus;
  readonly detail: string;
}

export interface FitResult {
  readonly symbol: string;
  readonly checks: readonly FitCheck[];
  readonly breaches: number;
}

export interface FitInput {
  readonly holdings: readonly HoldingLike[];
  readonly symbol: string;
  readonly sector: string | null;
  readonly amountINR: number;
  readonly limits: Limits;
  readonly excludedSectors: readonly string[];
  readonly excludedTickers: readonly string[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const valueOf = (h: HoldingLike) => holdingValue(h) ?? 0;

/** Would adding this amount of one name break the user's own rules? Pure. */
export function checkFit(input: FitInput): FitResult {
  const { holdings, limits } = input;
  const sector = input.sector === null ? null : canonicalSector(input.sector);
  const symbol = input.symbol.trim().toUpperCase();
  const amount = Math.max(0, input.amountINR);
  const total = holdings.reduce((sum, h) => sum + valueOf(h), 0);
  const after = total + amount;

  const excluded = input.excludedTickers.some((t) => same(t, symbol)) || (input.sector !== null && isExcludedSector(input.sector, input.excludedSectors));
  const heldValue = holdings.filter((h) => same(h.symbol, symbol)).reduce((sum, h) => sum + valueOf(h), 0);
  const stockBefore = total > 0 ? (heldValue / total) * 100 : 0;
  const stockPct = after > 0 ? ((heldValue + amount) / after) * 100 : 0;
  const sectorHeld = sector === null ? [] : holdings.filter((h) => h.sector !== null && same(canonicalSector(h.sector), sector));
  const sectorValue = sectorHeld.reduce((sum, h) => sum + valueOf(h), 0);
  const sectorBefore = total > 0 ? (sectorValue / total) * 100 : 0;
  const sectorPct = after > 0 ? ((sectorValue + amount) / after) * 100 : 0;
  const names = new Set(sectorHeld.map((h) => h.symbol.toUpperCase()));
  names.delete(symbol);

  const checks: FitCheck[] = [
    {
      id: 'exclusion',
      label: 'Your exclusions',
      chip: 'Exclusions',
      status: excluded ? 'fail' : 'pass',
      detail: excluded ? 'This ticker or its sector is on your exclusion list.' : 'Not on your exclusion list.',
    },
    {
      id: 'stock-limit',
      label: 'Single-stock limit',
      chip: `Stock ${stockPct.toFixed(1)}%`,
      status: stockPct > limits.maxStockPct ? 'fail' : 'pass',
      detail: `${symbol} goes from ${stockBefore.toFixed(1)}% to ${stockPct.toFixed(1)}% of the portfolio, against your ${limits.maxStockPct}% limit.`,
    },
    sector === null
      ? { id: 'sector-limit', label: 'Sector limit', chip: 'Sector ?', status: 'unknown', detail: 'The sector for this ticker is not known, so the sector limit was not checked.' }
      : {
          id: 'sector-limit',
          label: 'Sector limit',
          chip: `${sector} ${sectorPct.toFixed(1)}%`,
          status: sectorPct > limits.maxSectorPct ? 'fail' : 'pass',
          detail: `${sector} goes from ${sectorBefore.toFixed(1)}% to ${sectorPct.toFixed(1)}% of the portfolio, against your ${limits.maxSectorPct}% limit.`,
        },
    {
      id: 'overlap',
      label: 'Overlap',
      chip: names.size === 0 ? 'No overlap' : `${names.size} in sector`,
      status: 'pass',
      detail:
        sector === null
          ? 'Sector overlap unknown.'
          : names.size === 0
            ? `You hold no other ${sector} names.`
            : `You already hold ${names.size} ${names.size === 1 ? 'holding' : 'holdings'} in ${sector}.`,
    },
  ];
  return { symbol, checks, breaches: checks.filter((c) => c.status === 'fail').length };
}
