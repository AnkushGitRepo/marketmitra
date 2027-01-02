/** The markets heatmap (#1190). Shared by the API and the browser, so this file has no server imports. */

export const GROUP_IDS = ['top100', 'banks', 'it', 'pharma', 'auto'] as const;
export type GroupId = (typeof GROUP_IDS)[number];
export const UNIVERSES = ['holdings', 'nifty50', ...GROUP_IDS] as const;
export type Universe = (typeof UNIVERSES)[number];
export const UNIVERSE_LABEL: Record<Universe, string> = {
  holdings: 'My holdings',
  nifty50: 'Nifty 50',
  top100: 'Largest 100',
  banks: 'Largest banks',
  it: 'Largest IT software',
  pharma: 'Largest pharma',
  auto: 'Largest automobile',
};

export const SIZE_LABEL = {
  value: 'Your holding value',
  marketCap: 'Market cap',
  volume1d: 'Volume 1D',
  volume1w: 'Volume 1W',
  volume1m: 'Volume 1M',
  turnover1d: 'Turnover 1D',
  turnover1w: 'Turnover 1W',
  turnover1m: 'Turnover 1M',
  mono: 'Equal size',
} as const;
export type SizeKey = keyof typeof SIZE_LABEL;

export const COLOR_LABEL = {
  change1h: 'Change 1h, %',
  change4h: 'Change 4h, %',
  changeD: 'Change today, %',
  perfW: 'Performance 1W, %',
  perfM: 'Performance 1M, %',
  perf3m: 'Performance 3M, %',
  perf6m: 'Performance 6M, %',
  perfYtd: 'Performance this year, %',
  perfY: 'Performance 1Y, %',
  relVolume: 'Relative volume so far',
  volatilityD: 'Day range, %',
} as const;
export type ColorKey = keyof typeof COLOR_LABEL;
/** Colours that need candles, which are only loaded when asked for. */
export const isIntradayColor = (key: ColorKey): boolean => key === 'change1h' || key === 'change4h';

/** Null means the source did not give enough to work it out: never shown as zero. */
export type HeatmapMetrics = Readonly<Record<Exclude<SizeKey, 'mono'> | ColorKey, number | null>>;

export interface HeatmapTile {
  readonly symbol: string;
  readonly name: string;
  readonly sector: string;
  readonly price: number;
  readonly metrics: HeatmapMetrics;
}

export interface Heatmap {
  readonly universe: Universe;
  readonly tiles: readonly HeatmapTile[];
  /** Symbols with no live price, so a missing company is never silent. */
  readonly missing: readonly string[];
  /** True when some companies' history or details did not load in time. */
  readonly partial: boolean;
  readonly asOf: string;
}
