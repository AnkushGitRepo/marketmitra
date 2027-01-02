import { describe, expect, it } from 'vitest';
import { layoutHeatmap } from './layout';
import type { HeatmapMetrics, HeatmapTile } from './types';

const tile = (symbol: string, sector: string, marketCap: number | null): HeatmapTile => ({ symbol, name: symbol, sector, price: 1, metrics: { marketCap } as HeatmapMetrics });

describe('layoutHeatmap', () => {
  const tiles = [tile('A', 'IT', 30), tile('B', 'IT', 10), tile('C', 'Banks', 60), tile('D', 'Banks', null)];

  it('groups by sector, biggest first, and reports what has no size figure', () => {
    const { sectors, unsized } = layoutHeatmap(tiles, 'marketCap');
    expect(sectors.map((s) => s.item)).toEqual(['Banks', 'IT']);
    expect(sectors[1].tiles.map((t) => t.item.symbol)).toEqual(['A', 'B']);
    expect(unsized).toEqual(['D']);
  });

  it('gives every company a tile at equal size', () => {
    const { sectors, unsized } = layoutHeatmap(tiles, 'mono');
    expect(sectors.flatMap((s) => s.tiles)).toHaveLength(4);
    expect(unsized).toEqual([]);
  });
});
