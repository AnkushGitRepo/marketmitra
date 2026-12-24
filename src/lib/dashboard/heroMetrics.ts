// Numbers for the dashboard hero card. Pure, so the arithmetic (which is easy to get subtly wrong: the "today" percentage
// must be measured against yesterday's value, not today's) is tested.

export interface HeroInput {
  readonly totalValue: number;
  readonly invested: number;
  /** Cost of only the priced holdings. Total return uses it, so a holding with no quote is not shown as losing its whole cost. */
  readonly investedPriced?: number;
  /** Sum of quantity × today's per-share change across priced holdings. */
  readonly todayChange: number;
  /** False when the day change could not be worked out for every priced holding; default true. */
  readonly todayKnown?: boolean;
}

export interface HeroFigure {
  /** Rupee change (signed). */
  readonly amount: number;
  /** Percentage change, or null when it can't be computed (nothing invested / no previous value). */
  readonly pct: number | null;
  readonly tone: 'gain' | 'loss' | 'flat';
  /** False when the figure could not be computed, so it must be shown as a dash and not as zero. */
  readonly known: boolean;
}

export interface HeroMetrics {
  readonly today: HeroFigure;
  readonly total: HeroFigure;
}

const toneOf = (amount: number): HeroFigure['tone'] => (amount > 0 ? 'gain' : amount < 0 ? 'loss' : 'flat');

export function computeHero({ totalValue, invested, investedPriced, todayChange, todayKnown = true }: HeroInput): HeroMetrics {
  const costBasis = investedPriced ?? invested;
  // Today's % is relative to the value at yesterday's close: what you had before today's move.
  const previousValue = totalValue - todayChange;
  const totalReturn = totalValue - costBasis;
  return {
    today: todayKnown
      ? { amount: todayChange, pct: previousValue > 0 ? (todayChange / previousValue) * 100 : null, tone: toneOf(todayChange), known: true }
      : { amount: 0, pct: null, tone: 'flat', known: false },
    total: { amount: totalReturn, pct: costBasis > 0 ? (totalReturn / costBasis) * 100 : null, tone: toneOf(totalReturn), known: true },
  };
}

/** "+1.5%", "-0.8%", "0.0%" — or "—" when there is no percentage. */
export function formatSignedPct(pct: number | null, digits = 1): string {
  if (pct === null || !Number.isFinite(pct)) return '—';
  const fixed = Math.abs(pct).toFixed(digits);
  if (Number(fixed) === 0) return `${(0).toFixed(digits)}%`;
  return `${pct > 0 ? '+' : '-'}${fixed}%`;
}

/** "+₹773", "-₹1,200", "₹0" using the supplied rupee formatter (which handles the hide-values mask). */
export function formatSignedAmount(amount: number, format: (n: number) => string): string {
  if (amount > 0) return `+${format(amount)}`;
  return format(amount); // negatives already carry their own minus; zero has no sign
}
