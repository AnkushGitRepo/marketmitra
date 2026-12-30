// The visual blocks of a research report (#354). Built on the server from stored figures, never written by
// the model, so a number on a card, chart or table always comes from the data and never from a generation.

import type { FinancialPeriod } from './financialSeries';

export type CellFormat = 'text' | 'crore' | 'number' | 'multiple' | 'percent' | 'rupee';
export type Tone = 'positive' | 'negative' | 'neutral';

export interface KpiItem {
  readonly label: string;
  readonly value: string;
  readonly note?: string;
  readonly tone?: Tone;
}
export interface KpiGridBlock {
  readonly type: 'kpi_grid';
  readonly items: readonly KpiItem[];
}

export interface ChartSeries {
  readonly name: string;
  readonly values: readonly (number | null)[];
}
export interface BarChartBlock {
  readonly type: 'bar_chart';
  readonly title: string;
  /** Shown beside the title, e.g. "₹ Cr" or "%". */
  readonly unit: string;
  readonly orientation: 'vertical' | 'horizontal';
  readonly categories: readonly string[];
  readonly series: readonly ChartSeries[];
}

export interface DonutSlice {
  readonly label: string;
  readonly value: number;
}
export interface DonutChartBlock {
  readonly type: 'donut_chart';
  readonly title: string;
  readonly slices: readonly DonutSlice[];
}

export type TableCell = string | number | null;
/**
 * Which figure wins. 'low' counts only figures above zero (a P/E of zero or less is no bargain); 'low_or_zero' lets
 * zero win, for debt, where zero means none. A negative figure never wins when lower is better.
 */
export type BestRule = 'high' | 'low' | 'low_or_zero';

export interface TableColumn {
  readonly key: string;
  readonly label: string;
  readonly format: CellFormat;
  /** Which end of the column is the best one; that cell is highlighted. Omitted: no highlight. */
  readonly best?: BestRule;
}
export interface DataTableBlock {
  readonly type: 'data_table';
  readonly title: string;
  /** A line under the title: what the table is and is not. */
  readonly note?: string;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly Readonly<Record<string, TableCell>>[];
  /** Cells to mark as the best of their row, for a table laid out with a company per column (`best` on a column cannot do that). */
  readonly highlights?: readonly { readonly row: number; readonly column: string }[];
}

export interface ThesisColumn {
  readonly title: string;
  /** `positive` green, `risk` red, `watch` and `question` amber. */
  readonly tone: 'positive' | 'risk' | 'question' | 'watch';
  readonly items: readonly string[];
}
export interface ThesisBentoBlock {
  readonly type: 'thesis_bento';
  readonly columns: readonly ThesisColumn[];
}

export interface CardGridCard {
  readonly heading: string;
  readonly text: string;
  /** A short label on the card, such as "Margin: High". */
  readonly tag?: string;
}
/** Cards in a grid: a numbered checklist (two columns) or a row of stages such as a value chain (four). */
export interface CardGridBlock {
  readonly type: 'card_grid';
  readonly title: string;
  readonly columns: 2 | 4;
  readonly numbered: boolean;
  readonly cards: readonly CardGridCard[];
}

/** One metric of a trajectory chart: every company on the same axis, with the forward years drawn as a projection. */
export interface TrajectoryView {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly series: readonly ChartSeries[];
}
/** Several companies on one chart across fiscal years, with a switch between metrics; labels ending in "E" are projections. */
export interface TrajectoryChartBlock {
  readonly type: 'trajectory_chart';
  readonly title: string;
  readonly note?: string;
  /** Fiscal-year labels shared by every view and series. */
  readonly labels: readonly string[];
  /** Index of the first projected label, or null when every year is an actual. */
  readonly projectedFrom: number | null;
  readonly views: readonly TrajectoryView[];
}

/** Sales, operating profit and margin by fiscal year, drawn as one combined chart with a table view. */
export interface FinancialChartBlock {
  readonly type: 'financial_chart';
  readonly title: string;
  readonly unit: string;
  readonly periods: readonly FinancialPeriod[];
}

export type ResearchBlock = KpiGridBlock | BarChartBlock | DonutChartBlock | DataTableBlock | ThesisBentoBlock | CardGridBlock | FinancialChartBlock | TrajectoryChartBlock;

/** The blocks that exist, in order: a builder returns null for a block it has no data for. */
export function compactBlocks(blocks: readonly (ResearchBlock | null)[]): ResearchBlock[] {
  return blocks.filter((b): b is ResearchBlock => b !== null);
}
