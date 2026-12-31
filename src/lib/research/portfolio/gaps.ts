// What the portfolio report could not read (#1059). A blank figure then means "not loaded", not "not held", and both the
// reader and the model have to be told which holdings that covers.

import type { ResearchBlock } from '../blocks';

export interface DataGaps {
  /** Symbols whose company figures (sector, valuation, quality, growth) could not be read. */
  readonly fundamentals: readonly string[];
  /** Symbols whose price history, and so volatility, could not be read. */
  readonly prices: readonly string[];
}

export const NO_GAPS: DataGaps = { fundamentals: [], prices: [] };

const parts = (gaps: DataGaps): { heading: string; symbols: string }[] =>
  [
    { heading: 'Company figures', symbols: gaps.fundamentals.join(', ') },
    { heading: 'Price history', symbols: gaps.prices.join(', ') },
  ].filter((p) => p.symbols !== '');

/** The card at the top of the report; nothing when everything loaded. */
export function gapBlocks(gaps: DataGaps): ResearchBlock[] {
  const missing = parts(gaps);
  return missing.length === 0
    ? []
    : [
        {
          type: 'card_grid',
          title: 'Could not be loaded for this report',
          columns: 2,
          numbered: false,
          cards: missing.map((p) => ({
            heading: p.heading,
            text: `${p.symbols}. Blanks for these are not zero and not "no data": the health score, risk register and ranges are worked out without them and may miss a weakness. Run the report again later.`,
          })),
        },
      ];
}

/** The same, as a line in the facts the model is given; empty when everything loaded. */
export const gapFact = (gaps: DataGaps): string =>
  parts(gaps)
    .map((p) => `\n(${p.heading} could not be read from the data service for ${p.symbols}. Do not say or imply that no such figures exist.)`)
    .join('');
