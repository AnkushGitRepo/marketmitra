// Whether two period ends (YYYY-MM-DD) are a whole number of years apart, so a growth figure can be labelled with that
// number (#955). The same rule as the data service's CAGR (#946): same year-end month, exactly that many years on.

export function spansYears(earlier: string, later: string, years: number): boolean {
  const [earlierYear, earlierMonth] = earlier.split('-');
  const [laterYear, laterMonth] = later.split('-');
  return Number(laterYear) - Number(earlierYear) === years && earlierMonth === laterMonth;
}

// Shareholding is reported per calendar quarter, but a quarter can be missing and an extra mid-quarter filing can appear,
// so a change or a run is measured by the quarter each date falls in, never by counting rows (#929).

function quarterIndex(date: string): number {
  const [year, month] = date.split('-').map(Number);
  return year * 4 + Math.floor((month - 1) / 3);
}

const newestFirst = <T>(rows: readonly T[], dateOf: (row: T) => string): T[] =>
  [...rows].sort((a, b) => dateOf(b).localeCompare(dateOf(a)));

/** The last row of the quarter `quarters` before the newest row's quarter; undefined when that quarter is missing. */
export function rowQuartersBefore<T>(rows: readonly T[], dateOf: (row: T) => string, quarters: number): T | undefined {
  const sorted = newestFirst(rows, dateOf);
  if (sorted.length === 0) return undefined;
  const wanted = quarterIndex(dateOf(sorted[0])) - quarters;
  return sorted.find((row) => quarterIndex(dateOf(row)) === wanted);
}

/** One row per quarter (its last), newest first, up to the first missing quarter. */
export function unbrokenQuarters<T>(rows: readonly T[], dateOf: (row: T) => string): T[] {
  const sorted = newestFirst(rows, dateOf);
  const perQuarter = sorted.filter((row, i) => i === 0 || quarterIndex(dateOf(row)) !== quarterIndex(dateOf(sorted[i - 1])));
  const gap = perQuarter.findIndex((row, i) => i > 0 && quarterIndex(dateOf(perQuarter[i - 1])) - quarterIndex(dateOf(row)) !== 1);
  return gap === -1 ? perQuarter : perQuarter.slice(0, gap);
}
