// The text under the Stock SIP tab's "no match" heading (#912).

export interface SipNoMatchInput {
  readonly hosted: boolean;
  /** A sector, tier, price cap or search term is set. */
  readonly narrowed: boolean;
  readonly qualityFloor: boolean;
}

/** The maintenance script is only mentioned on a local install with nothing filtered out by hand. */
export function sipNoMatchMessage({ hosted, narrowed, qualityFloor }: SipNoMatchInput): string {
  const advice = qualityFloor
    ? 'No stocks match these filters. Try removing a filter or turning off the quality floor.'
    : 'No stocks match these filters. Reset filters to start again.';
  if (hosted || narrowed) return advice;
  return `${advice} On a new local install, run scripts/refresh_stock_sips.py to fill in the Stock SIP figures.`;
}
