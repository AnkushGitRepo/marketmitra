import Link from 'next/link';
import { formatMetric, toneFor } from '@/lib/heatmap/scale';
import { COLOR_LABEL, SIZE_LABEL, type ColorKey, type HeatmapTile, type SizeKey } from '@/lib/heatmap/types';
import styles from './Heatmap.module.css';

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

interface HeatmapTableProps {
  readonly tiles: readonly HeatmapTile[];
  readonly color: ColorKey;
  readonly size: SizeKey;
}

/** The same figures as the map, best first: for phones, screen readers and exact values. */
export function HeatmapTable({ tiles, color, size }: HeatmapTableProps) {
  const rank = (t: HeatmapTile): number => t.metrics[color] ?? Number.NEGATIVE_INFINITY;
  const rows = [...tiles].sort((a, b) => rank(b) - rank(a));

  return (
    <div className={styles.scroll} tabIndex={0} role="region" aria-label="Heatmap table">
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Stock</th>
            <th scope="col">{COLOR_LABEL[color]}</th>
            <th scope="col">Price (₹)</th>
            {size === 'mono' ? null : <th scope="col">{SIZE_LABEL[size]}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.symbol}>
              <th scope="row">
                <Link href={`/stock/${encodeURIComponent(t.symbol.toLowerCase())}`} prefetch={false}>{t.symbol}</Link>
                <span>{t.sector}</span>
              </th>
              <td><span className={styles.chip} data-tone={toneFor(color, t.metrics[color])}>{formatMetric(color, t.metrics[color])}</span></td>
              <td>{t.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</td>
              {size === 'mono' ? null : <td>{t.metrics[size] === null ? '—' : `${size === 'value' || size === 'marketCap' || size.startsWith('turnover') ? '₹' : ''}${compact.format(t.metrics[size])}`}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
