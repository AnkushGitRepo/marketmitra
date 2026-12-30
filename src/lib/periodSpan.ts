// Whether two period ends (YYYY-MM-DD) are a whole number of years apart, so a growth figure can be labelled with that
// number (#955). The same rule as the data service's CAGR (#946): same year-end month, exactly that many years on.

export function spansYears(earlier: string, later: string, years: number): boolean {
  const [earlierYear, earlierMonth] = earlier.split('-');
  const [laterYear, laterMonth] = later.split('-');
  return Number(laterYear) - Number(earlierYear) === years && earlierMonth === laterMonth;
}
