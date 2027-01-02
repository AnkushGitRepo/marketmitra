export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Weighted<T> {
  readonly item: T;
  readonly value: number;
}

export type Placed<T> = Box & { readonly item: T };

/** Worst width-to-height ratio of a row of areas laid along a side of this length. */
function worst(areas: readonly number[], side: number): number {
  const sum = areas.reduce((a, b) => a + b, 0);
  const max = Math.max(...areas);
  const min = Math.min(...areas);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

/** Squarified treemap (Bruls, Huizing, van Wijk): largest first, keeping tiles close to square. */
export function squarify<T>(items: readonly Weighted<T>[], box: Box): Placed<T>[] {
  const sorted = items.filter((i) => Number.isFinite(i.value) && i.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, i) => sum + i.value, 0);
  if (total <= 0) return [];
  const scale = (box.width * box.height) / total;

  const place = (rest: readonly Weighted<T>[], free: Box): Placed<T>[] => {
    if (rest.length === 0) return [];
    const side = Math.min(free.width, free.height);
    let count = 1;
    while (count < rest.length && worst(rest.slice(0, count + 1).map((i) => i.value * scale), side) <= worst(rest.slice(0, count).map((i) => i.value * scale), side)) count += 1;

    const row = rest.slice(0, count);
    const area = row.reduce((sum, i) => sum + i.value * scale, 0);
    const wide = free.width >= free.height;
    const thickness = area / side;
    let offset = 0;
    const placed = row.map((i): Placed<T> => {
      const length = (i.value * scale) / thickness;
      const rect = wide
        ? { x: free.x, y: free.y + offset, width: thickness, height: length }
        : { x: free.x + offset, y: free.y, width: length, height: thickness };
      offset += length;
      return { item: i.item, ...rect };
    });
    const remaining = wide
      ? { x: free.x + thickness, y: free.y, width: free.width - thickness, height: free.height }
      : { x: free.x, y: free.y + thickness, width: free.width, height: free.height - thickness };
    return [...placed, ...place(rest.slice(count), remaining)];
  };

  return place(sorted, box);
}
