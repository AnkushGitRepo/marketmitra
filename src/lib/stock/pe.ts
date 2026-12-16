import type { RatioOut } from '@/lib/dashboard/fundamentalsApi';

/** The trailing P/E from the company ratios (the figure on the stock page), or null when there is none. A zero or
 * negative P/E means no earnings to price against, so it is null too: it must never read as "cheap". */
export function peFromRatios(ratios: readonly RatioOut[] | null): number | null {
  const value = Number(ratios?.find((r) => r.name === 'Stock P/E')?.value);
  return Number.isFinite(value) && value > 0 ? value : null;
}
