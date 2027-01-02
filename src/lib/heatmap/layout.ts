import { squarify, type Box, type Placed } from './treemap';
import type { HeatmapTile, SizeKey } from './types';

/** The drawing's own units; the component turns them into percentages. */
export const MAP_BOX: Box = { x: 0, y: 0, width: 1000, height: 520 };
export const SECTOR_HEAD = 20;

export type SectorBlock = Placed<string> & { readonly head: number; readonly tiles: readonly Placed<HeatmapTile>[] };

export function layoutHeatmap(tiles: readonly HeatmapTile[], size: SizeKey): { sectors: SectorBlock[]; unsized: string[] } {
  const weigh = (t: HeatmapTile): number => (size === 'mono' ? 1 : (t.metrics[size] ?? 0));
  const sized = tiles.filter((t) => weigh(t) > 0);
  const names = [...new Set(sized.map((t) => t.sector))];
  const blocks = squarify(
    names.map((name) => ({ item: name, value: sized.filter((t) => t.sector === name).reduce((sum, t) => sum + weigh(t), 0) })),
    MAP_BOX
  );
  const sectors = blocks.map((block) => {
    const head = Math.min(SECTOR_HEAD, block.height / 2);
    const inner = { x: 0, y: 0, width: block.width, height: block.height - head };
    const members = sized.filter((t) => t.sector === block.item).map((t) => ({ item: t, value: weigh(t) }));
    return { ...block, head, tiles: squarify(members, inner) };
  });
  return { sectors, unsized: tiles.filter((t) => weigh(t) <= 0).map((t) => t.symbol) };
}
