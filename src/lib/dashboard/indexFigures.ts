import type { IndexQuoteOut } from './fundamentalsApi';

export interface IndexFigures {
  /** Level with Indian grouping, or null when the data service sent nothing readable. */
  readonly value: string | null;
  readonly change: string | null;
  readonly changePct: string | null;
  readonly tone: 'up' | 'down' | 'flat';
}

const MINUS = '−';

const readNumber = (text: string): number | null => {
  if (text.trim() === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

const signed = (n: number, suffix = ''): string =>
  `${n < 0 ? MINUS : n > 0 ? '+' : ''}${Math.abs(n).toFixed(2)}${suffix}`;

/** What an index card prints. A missing or unreadable figure is null (shown as a dash), never 0 or NaN. */
export function indexFigures(index: IndexQuoteOut): IndexFigures {
  const value = readNumber(index.value);
  const change = readNumber(index.change);
  const pct = readNumber(index.change_pct);
  return {
    value: value === null ? null : value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    change: change === null ? null : signed(change),
    changePct: pct === null ? null : signed(pct, '%'),
    tone: change === null ? 'flat' : change > 0 ? 'up' : change < 0 ? 'down' : 'flat',
  };
}
