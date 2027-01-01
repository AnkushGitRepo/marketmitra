// Mitra Fund X-Ray (#274): three plain findings about a fund set against the user's own
// portfolio, computed from numbers we hold. Pure, so it tests without a browser and the AI
// only ever words what is already here. Descriptive, never advice: no buy/avoid verdicts, and
// no claim about individual stocks, because a fund's own holdings are not loaded.

import type { Tone } from '@/lib/ai/briefSpecs';
import type { HoldingLike } from '@/lib/portfolio/portfolioMetrics';
import { storedSectorNames } from './sectorNames';
import type { FundDetail, FundPeerStats, FundSummary } from './types';
import { holdingValue } from '@/lib/portfolio/valuation';

/** The sector weight at which the portfolio risk card also starts to call a sector heavy. */
export const SECTOR_WATCH_PCT = 30;
/** Fewer peers with a figure than this and a median would mean little. */
const MIN_PEERS_FOR_MEDIAN = 3;
/** A fund this much dearer or more volatile than its peers' median is flagged. */
const WORSE_THAN_MEDIAN_RATIO = 1.2;
/** Only a fund this much cheaper than its peers' median is called out as positive, not one a hair below it. */
const CLEARLY_CHEAPER_RATIO = 0.9;
const MAX_HOLDINGS_NAMED = 4;

/** The one place the scope of the overlap finding is stated: the card's footer. The findings themselves just say what is true. */
export const XRAY_SCOPE_NOTE = "Sector level only: this fund's own holdings are not loaded.";

/** "Flexi Cap Fund" and "Thematic Fund" are SEBI category names; as a fund type they read "Flexi Cap" and "Thematic". */
function kindOf(label: string): string {
  return label.replace(/\s+funds?$/i, '') || label;
}

/** The sectors each fund theme points at, as the findings name them; `sectorNames.ts` lists the other names holdings carry. */
const THEME_SECTORS: Readonly<Record<string, readonly string[]>> = {
  'Financial services': ['Financial Services'],
  Healthcare: ['Healthcare'],
  Technology: ['Technology'],
  'Energy and resources': ['Energy', 'Basic Materials'],
  Consumption: ['Consumer Defensive', 'Consumer Cyclical'],
  Infrastructure: ['Industrials', 'Utilities'],
  Defence: ['Industrials'],
  Housing: ['Real Estate'],
};

/** The sectors a fund theme invests in; empty when the theme is not tied to sectors (international, quant, ...). */
export function sectorsForTheme(peerGroup: string | null): readonly string[] {
  return (peerGroup && THEME_SECTORS[peerGroup]) || [];
}

export interface SectorExposure {
  /** Share of the priced portfolio, in percent. */
  readonly pct: number;
  /** Holdings in those sectors, largest first. */
  readonly symbols: readonly string[];
  /** Holdings left out of the weight because they have no live price. */
  readonly unpriced: number;
  /** Priced holdings whose company profile has no sector: counted as outside the sectors. */
  readonly unclassified: number;
}


/**
 * Weight of the named sectors in the priced portfolio, or null when nothing is priced (no weight can be stated).
 * A holding matches under the sector's own name or a stored industry name, whatever its case; holdings with no price
 * or no sector are counted, not guessed at.
 */
export function sectorExposure(holdings: readonly HoldingLike[], sectors: readonly string[]): SectorExposure | null {
  const wanted = storedSectorNames(sectors);
  const priced = holdings.flatMap((h) => {
    const value = holdingValue(h);
    return value !== null && value > 0 ? [{ h, value }] : [];
  });
  const unpriced = holdings.length - priced.length;
  if (priced.length === 0) return null;
  // The weight is a share of everything priced; a holding whose sector is unknown counts as outside the sectors.
  const total = priced.reduce((sum, p) => sum + p.value, 0);
  const unclassified = priced.filter((p) => p.h.sector === null).length;
  const inSectors = priced
    .filter((p) => p.h.sector !== null && wanted.has(p.h.sector.toLowerCase()))
    .sort((a, b) => b.value - a.value);
  const value = inSectors.reduce((sum, p) => sum + p.value, 0);
  return { pct: (value / total) * 100, symbols: inSectors.map((p) => p.h.symbol), unpriced, unclassified };
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const known = (value: number | null | undefined): value is number => value != null && Number.isFinite(value);

/** Median of a figure across peers, or null when too few peers have it. */
function peerMedian(peers: readonly FundSummary[], read: (f: FundSummary) => number | null): number | null {
  const values = peers.map(read).filter(known);
  return values.length >= MIN_PEERS_FOR_MEDIAN ? median(values) : null;
}

export type XrayKey = 'role' | 'overlap' | 'cost';

export interface XrayItem {
  readonly key: XrayKey;
  readonly tone: Tone;
  readonly text: string;
}

export interface XrayFacts {
  readonly items: readonly XrayItem[];
  /** The fund's comparison group (a theme for sector funds). */
  readonly theme: string | null;
  readonly sectors: readonly string[];
  /** Portfolio weight in the fund's sectors; null when the fund points at no sector or nothing is priced. */
  readonly portfolioPct: number | null;
  readonly peerCount: number;
}

const pct = (n: number, digits = 1): string => `${n.toFixed(digits)}%`;
const joinNames = (names: readonly string[]): string => {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

function roleItem(fund: FundDetail, peers: readonly FundSummary[], label: string, peerStats?: FundPeerStats | null): XrayItem {
  const vol = fund.std_dev_3y;
  if (!known(vol)) {
    return { key: 'role', tone: 'neutral', text: `A ${kindOf(label)} fund. Its 3-year risk figures are not stored yet.` };
  }
  const hasFull = Boolean(peerStats && peerStats.count >= MIN_PEERS_FOR_MEDIAN && known(peerStats.std_dev_3y));
  const peerVol = hasFull ? (peerStats!.std_dev_3y as number) : peerMedian(peers, (f) => f.std_dev_3y);
  const peerLabel = hasFull ? "peers' median" : "best-performing peers' median";
  const worst = known(fund.max_drawdown_3y) ? ` and a worst fall of ${pct(Math.abs(fund.max_drawdown_3y))}` : '';
  const versus = peerVol === null ? ' (too few peers with a figure to compare)' : ` against its ${peerLabel} of ${pct(peerVol)}`;
  const heavy = peerVol !== null && vol > peerVol * WORSE_THAN_MEDIAN_RATIO;
  return {
    key: 'role',
    tone: heavy ? 'warning' : 'neutral',
    text: `A ${kindOf(label)} fund with 3-year volatility of ${pct(vol)}${versus}${worst}.`,
  };
}

function leftOut(exposure: Pick<SectorExposure, 'unpriced' | 'unclassified'>): string {
  const parts = [
    exposure.unpriced > 0 ? `${exposure.unpriced} without a live price is not counted` : '',
    exposure.unclassified > 0 ? `${exposure.unclassified} without a sector counts as outside` : '',
  ].filter(Boolean);
  return parts.length > 0 ? ` (${parts.join('; ')})` : '';
}

function overlapItem(
  holdings: readonly HoldingLike[] | null,
  sectors: readonly string[],
  theme: string | null,
  label: string,
): { item: XrayItem; pct: number | null } {
  const neutral = (text: string, pct: number | null = null) => ({ item: { key: 'overlap' as const, tone: 'neutral' as const, text }, pct });
  const kind = kindOf(label);

  // A fund tied to no single sector has no sector weight to work out, so it is described by what it is.
  if (sectors.length === 0) {
    return theme === 'International'
      ? neutral('Invests in overseas markets, so part of its return follows foreign stocks and the rupee rather than Indian ones, which is where your holdings are.')
      : neutral(`A ${kind} fund holds across sectors rather than one, so there is no single sector to line up against your holdings.`);
  }

  // A failed read, no holdings and no prices are three different situations; each says which it is.
  if (holdings === null) return neutral('Your holdings could not be read just now, so portfolio fit is not shown.');
  if (holdings.length === 0) return neutral('Add your holdings to see how this fund fits what you own.');
  const exposure = sectorExposure(holdings, sectors);
  if (exposure === null) return neutral('None of your holdings has a live price right now, so portfolio fit cannot be worked out.');

  const names = joinNames(sectors);
  if (exposure.pct === 0) {
    return neutral(`None of your holdings are in ${names}, the sector(s) a ${kind} fund invests in.${leftOut(exposure)}`, 0);
  }
  const held = joinNames(exposure.symbols.slice(0, MAX_HOLDINGS_NAMED));
  const more = exposure.symbols.length > MAX_HOLDINGS_NAMED ? ' and others' : '';
  const heavy = exposure.pct >= SECTOR_WATCH_PCT;
  return {
    item: {
      key: 'overlap',
      // "Watch" is the same concentration flag the portfolio risk card uses, a fact about the weight and not about the fund.
      tone: heavy ? 'warning' : 'neutral',
      text: `${pct(exposure.pct)} of your priced holdings is in ${names} (${held}${more}), the sector(s) a ${kind} fund invests in${heavy ? '; that is already a large share of the portfolio' : ''}.${leftOut(exposure)}`,
    },
    pct: exposure.pct,
  };
}

function costItem(fund: FundDetail, peers: readonly FundSummary[], peerStats?: FundPeerStats | null): XrayItem {
  const expense = fund.expense_ratio;
  const fall = known(fund.max_drawdown_3y) ? Math.abs(fund.max_drawdown_3y) : null;
  if (!known(expense) && fall === null) {
    return { key: 'cost', tone: 'neutral', text: 'Expense ratio and worst fall are not stored for this fund yet.' };
  }
  const hasFull = Boolean(peerStats && peerStats.count >= MIN_PEERS_FOR_MEDIAN);
  const fullExpense = hasFull && known(peerStats?.expense_ratio) ? peerStats!.expense_ratio : null;
  const fullFall = hasFull && known(peerStats?.max_drawdown_3y) ? Math.abs(peerStats!.max_drawdown_3y) : null;
  const peerExpense = fullExpense ?? peerMedian(peers, (f) => f.expense_ratio);
  const peerFall = fullFall ?? peerMedian(peers, (f) => (known(f.max_drawdown_3y) ? Math.abs(f.max_drawdown_3y) : null));
  const expLabel = fullExpense !== null ? "peers' median" : "best-performing peers' median";
  const fallLabel = fullFall !== null ? "peers' median" : "best-performing peers' median";

  const parts: string[] = [];
  if (known(expense)) {
    parts.push(`Expense ratio ${expense.toFixed(2)}%${peerExpense === null ? '' : ` against its ${expLabel} of ${peerExpense.toFixed(2)}%`}`);
  }
  if (fall !== null) {
    parts.push(`worst 3-year fall ${pct(fall)}${peerFall === null ? '' : ` against its ${fallLabel} of ${pct(peerFall)}`}`);
  }
  const comparable = (known(expense) && peerExpense !== null) || (fall !== null && peerFall !== null);
  const suffix = comparable ? '' : ' (too few peers with a figure to compare)';

  const dearer = known(expense) && peerExpense !== null && expense > peerExpense * WORSE_THAN_MEDIAN_RATIO;
  const deeper = fall !== null && peerFall !== null && fall > peerFall * WORSE_THAN_MEDIAN_RATIO;
  const cheaper = known(expense) && peerExpense !== null && expense < peerExpense * CLEARLY_CHEAPER_RATIO;
  const tone: Tone = dearer || deeper ? 'warning' : cheaper ? 'positive' : 'neutral';
  const text = parts.join('; ');
  return { key: 'cost', tone, text: `${text.charAt(0).toUpperCase()}${text.slice(1)}${suffix}.` };
}

/** The three findings for `fund`, against its peers (preferring full-group `peerStats` when available, #690) and the user's holdings. */
/** `holdings` is null when they could not be read, which is not the same as having none. */
export function buildXray(
  fund: FundDetail,
  peers: readonly FundSummary[],
  holdings: readonly HoldingLike[] | null,
  peerStats?: FundPeerStats | null,
): XrayFacts {
  const theme = fund.peer_group;
  const label = theme ?? fund.sub_category ?? fund.category;
  const sectors = sectorsForTheme(theme);
  const overlap = overlapItem(holdings, sectors, theme, label);
  return {
    items: [roleItem(fund, peers, label, peerStats), overlap.item, costItem(fund, peers, peerStats)],
    theme,
    sectors,
    portfolioPct: overlap.pct,
    peerCount: peerStats ? peerStats.count : peers.length,
  };
}
