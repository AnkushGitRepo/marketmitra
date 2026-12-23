'use client';

import { useState } from 'react';
import { PillTabs } from '@/components/dashboard-charts/PillTabs';
import type { FinTable } from '@/lib/dashboard/transforms';
import { buildCharts, parseCell, rowTone, splitSparseRows, statementStrip, toPercentMix, type ChartWindow } from '@/lib/stock/finSeries';
import { MOBILE_PERIODS, recentColumns } from '@/lib/stock/finView';
import { StatementChart } from './StatementChart';
import { useIsMobile } from './useIsMobile';
import styles from './DeepDive.module.css';

export type StatementKey = 'profit_and_loss' | 'balance_sheet' | 'cash_flow';

const FIN_TABS: StatementKey[] = ['profit_and_loss', 'balance_sheet', 'cash_flow'];
const FIN_LABELS: Record<StatementKey, string> = { profit_and_loss: 'P&L', balance_sheet: 'Balance sheet', cash_flow: 'Cash flow' };

type ViewKey = 'table' | 'chart';
const VIEWS: ViewKey[] = ['table', 'chart'];
const VIEW_LABELS: Record<ViewKey, string> = { table: 'Table', chart: 'Chart' };

type RangeKey = '5Y' | 'All';
const RANGES: RangeKey[] = ['5Y', 'All'];
const RANGE_YEARS: Record<RangeKey, ChartWindow> = { '5Y': 5, All: 'all' };
type MixKey = 'rupees' | 'mix';
const MIXES: MixKey[] = ['rupees', 'mix'];
const MIX_LABELS: Record<MixKey, string> = { rupees: '₹ Cr', mix: '% mix' };

interface FinancialsPanelProps {
  readonly financials: Record<StatementKey, FinTable>;
}

/** Annual statements (the data source has no quarterly series, so there is no Quarterly switch). The metric column stays put while the years scroll. */
export function FinancialsPanel({ financials }: FinancialsPanelProps) {
  const [statement, setStatement] = useState<StatementKey>('profit_and_loss');
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState<ViewKey>('table');
  const [showSparse, setShowSparse] = useState(false);
  const [range, setRange] = useState<RangeKey>('5Y');
  const [mix, setMix] = useState<MixKey>('rupees');
  const isMobile = useIsMobile();
  const full = financials[statement];
  const limited = isMobile && !showAll;
  const table = recentColumns(full, limited ? MOBILE_PERIODS : 'all');
  const hidden = full.cols.length - table.cols.length;
  // Which rows are one-year-only is decided over every year, then applied to the years on screen.
  const sparseLabels = new Set(splitSparseRows(full.rows).sparse.map((r) => r.label));
  const main = table.rows.filter((r) => !sparseLabels.has(r.label));
  const sparse = table.rows.filter((r) => sparseLabels.has(r.label));
  const rows = showSparse ? [...main, ...sparse] : main;
  // Charts always use every year, even when a phone's table shows only the latest few.
  const chartSet = view === 'chart' ? buildCharts(statement, full, RANGE_YEARS[range]) : { charts: [], note: null };
  const charts = statement === 'balance_sheet' && mix === 'mix' ? chartSet.charts.map(toPercentMix) : chartSet.charts;
  const strip = view === 'chart' ? statementStrip(statement, full) : [];

  return (
    <div>
      <div className={styles.finHead}>
        <p className={styles.note}>Annual · ₹ crore</p>
        <div className={styles.finControls}>
          <PillTabs options={VIEWS} value={view} onChange={setView} labels={VIEW_LABELS} />
          <PillTabs options={FIN_TABS} value={statement} onChange={setStatement} labels={FIN_LABELS} />
        </div>
      </div>
      {view === 'chart' && table.rows.length > 0 && (
        <>
          <div className={styles.chartTools}>
            <PillTabs options={RANGES} value={range} onChange={setRange} labels={{ '5Y': 'Last 5 years', All: 'All years' }} />
            {statement === 'balance_sheet' && <PillTabs options={MIXES} value={mix} onChange={setMix} labels={MIX_LABELS} />}
          </div>
          {strip.length > 0 && (
            <ul className={styles.finStrip} aria-label={`${FIN_LABELS[statement]} summary, latest full year`}>
              {strip.map((item) => (
                <li key={item.label} className={styles.finStripItem}>
                  <span className={styles.note}>{item.label}</span> <strong>{item.value}</strong>
                </li>
              ))}
            </ul>
          )}
          {charts.length > 0 ? (
            charts.map((spec) => <StatementChart key={`${statement}-${range}-${mix}-${spec.id}`} spec={spec} />)
          ) : (
            <p className={styles.note}>There is not enough data to draw a {FIN_LABELS[statement]} chart for this company. The table has what we have.</p>
          )}
          {chartSet.note && <p className={styles.note}>{chartSet.note}</p>}
        </>
      )}
      {view === 'table' && table.rows.length > 0 ? (
        <>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {table.cols.map((label, i) => (
                    <th key={i} scope="col" className={i === 0 ? styles.stickyHead : styles.numHead}>
                      {i === 0 ? 'Metric' : label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className={`${styles.finRow} ${rowTone(row.label) === 'subtotal' ? styles.subtotalRow : ''}`}>
                    <th scope="row" className={styles.stickyCell}>
                      {row.label}
                    </th>
                    {row.cells.map((cell, i) => (
                      <td key={i} className={`${styles.numCell} ${(parseCell(cell) ?? 0) < 0 ? styles.negCell : ''}`}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sparse.length > 0 && (
            <button type="button" className={styles.linkBtn} onClick={() => setShowSparse((v) => !v)}>
              {showSparse ? 'Hide one-year rows' : `Show ${sparse.length} row${sparse.length === 1 ? '' : 's'} reported for one year only`}
            </button>
          )}
          {isMobile && (hidden > 0 || showAll) && (
            <button type="button" className={styles.linkBtn} onClick={() => setShowAll((v) => !v)}>
              {showAll ? `Show latest ${MOBILE_PERIODS} years` : `Show all ${full.cols.length - 1} years`}
            </button>
          )}
        </>
      ) : null}
      {table.rows.length === 0 && (
        <p className={styles.note}>No {FIN_LABELS[statement].toLowerCase()} data available for this company yet.</p>
      )}
    </div>
  );
}
