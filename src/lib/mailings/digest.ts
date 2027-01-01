import type { DigestEmailInput, DigestIpo, DigestStock, IndexFigure } from '@/emails/emails';
import type { Ipo } from '@/lib/dashboard/iposApi';
import { quoteTime } from '@/lib/dashboard/quoteFreshness';

// The daily market digest, built from live quotes and the open IPOs (ADR 0115, #649). Pure: quotes and the clock are passed in.
// The one-sentence summary is written by rule from the figures, so the email costs no AI call and never says more than the data does.

type Quote = Record<string, unknown>;

const MOVERS = 3;
const MAX_IPOS = 3;
const MINUS = '−';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const inr = (n: number): string => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number): string => Math.abs(n).toFixed(2);

export function indexFigure(q: Quote | undefined): IndexFigure | null {
  const price = num(q?.regularMarketPrice);
  if (price === null) return null;
  const change = num(q?.regularMarketChangePercent);
  const value = price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (change === null || Math.abs(change) < 0.005) return { value, change: 'unchanged', dir: 'neutral' };
  return change > 0 ? { value, change: `up ${pct(change)}%`, dir: 'gain' } : { value, change: `down ${pct(change)}%`, dir: 'loss' };
}

const tickerOf = (q: Quote): string => String(q.symbol ?? '').replace(/\.NS$/i, '');

function stockRow(q: Quote, change: number, price: number): DigestStock {
  const ticker = tickerOf(q);
  const name = String(q.shortName ?? q.longName ?? ticker);
  return { ticker, name, price: inr(price), changeText: change > 0 ? `▲ +${pct(change)}%` : `▼ ${MINUS}${pct(change)}%` };
}

export function moversFrom(quotes: readonly Quote[]): { gainers: DigestStock[]; losers: DigestStock[] } {
  const rows = quotes.flatMap((q) => {
    const change = num(q.regularMarketChangePercent);
    const price = num(q.regularMarketPrice);
    return change === null || price === null || Math.abs(change) < 0.005 ? [] : [{ q, change, price }];
  });
  const row = (r: (typeof rows)[number]) => stockRow(r.q, r.change, r.price);
  return {
    gainers: rows.filter((r) => r.change > 0).sort((a, b) => b.change - a.change).slice(0, MOVERS).map(row),
    losers: rows.filter((r) => r.change < 0).sort((a, b) => a.change - b.change).slice(0, MOVERS).map(row),
  };
}

const dayMonth = (iso: string | null): string => {
  if (!iso) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
};

export function ipoLines(ipos: readonly Ipo[]): DigestIpo[] {
  return ipos
    .filter((i) => i.status === 'open')
    .slice(0, MAX_IPOS)
    .map((i) => ({
      name: i.name,
      dates: [dayMonth(i.open_date), dayMonth(i.close_date)].filter(Boolean).join(' – ') || 'Dates not announced',
      priceBand: i.price !== null ? `₹${i.price} a share` : 'Price not announced',
      ipoType: i.category === 'sme' ? 'SME' : 'Mainboard',
    }));
}

const IST = 'Asia/Kolkata';

/** The calendar day in India as `YYYY-MM-DD`, and its weekday (0 = Sunday). */
export function indiaDay(now: Date): { key: string; weekday: number } {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
  return { key, weekday };
}

const NEUTRAL: IndexFigure = { value: '—', change: 'not available', dir: 'neutral' };

function summarise(nifty: IndexFigure, gainers: readonly DigestStock[], losers: readonly DigestStock[], openIpos: number | null): string {
  const parts = [`NIFTY 50 is at ${nifty.value}, ${nifty.change}.`];
  if (gainers[0]) parts.push(`Biggest gainer in the index: ${gainers[0].ticker} (${gainers[0].changeText.replace('▲ ', '')}).`);
  if (losers[0]) parts.push(`Biggest loser: ${losers[0].ticker} (${losers[0].changeText.replace('▼ ', '')}).`);
  if (openIpos === null) parts.push('Open IPOs could not be checked right now.');
  else if (openIpos > 0) parts.push(`${openIpos} ${openIpos === 1 ? 'IPO is' : 'IPOs are'} open.`);
  return parts.join(' ');
}

export interface DigestSource {
  readonly indexQuotes: readonly Quote[];
  readonly stockQuotes: readonly Quote[];
  /** Null when the IPO data service was unavailable (#697). */
  readonly ipos: readonly Ipo[] | null;
  readonly now: Date;
  readonly appUrl: string;
  readonly firstName: string | null;
  readonly unsubscribeUrl: string;
  readonly contactLine: string | undefined;
}

/** Null when there is no headline index level to report: better no email than an empty one. */
export function buildDigestInput(s: DigestSource): DigestEmailInput | null {
  const find = (symbol: string) => s.indexQuotes.find((q) => q.symbol === symbol);
  const niftyQuote = find('^NSEI');
  const nifty = indexFigure(niftyQuote);
  if (!nifty) return null;
  const { gainers, losers } = moversFrom(s.stockQuotes);
  const ipos = s.ipos === null ? [] : ipoLines(s.ipos);
  const vix = indexFigure(find('^INDIAVIX'));
  // The send time is not the price's time: with none from Yahoo, the email names no clock time (#1053).
  const tradedAt = niftyQuote ? quoteTime(niftyQuote) : null;
  return {
    appUrl: s.appUrl,
    contactLine: s.contactLine,
    unsubscribeUrl: s.unsubscribeUrl,
    period: 'Daily',
    dateLabel: new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: IST }).format(s.now).replace(/^(\w+) /, '$1, '),
    firstName: s.firstName,
    nifty50: nifty,
    sensex: indexFigure(find('^BSESN')) ?? NEUTRAL,
    niftybank: indexFigure(find('^NSEBANK')) ?? NEUTRAL,
    // A rise in the volatility index is not "good" or "bad" news by colour alone, so it stays neutral.
    vix: vix ? { ...vix, dir: 'neutral' } : NEUTRAL,
    mitraSummary: summarise(nifty, gainers, losers, s.ipos === null ? null : ipos.length),
    gainers,
    losers,
    ipos,
    dataAsOf: tradedAt
      ? `${new Intl.DateTimeFormat('en-US', { timeZone: IST, hour: 'numeric', minute: '2-digit' }).format(tradedAt).replace(/\s/g, ' ')} IST`
      : 'the last update received',
  };
}
