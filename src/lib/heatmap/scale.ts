import type { ColorKey } from './types';

export type Tone = 'neg3' | 'neg2' | 'neg1' | 'flat' | 'pos1' | 'pos2' | 'pos3' | 'heat0' | 'heat1' | 'heat2' | 'heat3' | 'none';

/** The move, in percent, that earns the strongest colour: longer periods move more. */
const STRONG: Partial<Record<ColorKey, number>> = { change1h: 1, change4h: 1.5, changeD: 2, perfW: 5, perfM: 10, perf3m: 20, perf6m: 30, perfYtd: 40, perfY: 40 };
const HEAT: Partial<Record<ColorKey, readonly [number, number, number]>> = { relVolume: [1, 1.5, 2.5], volatilityD: [1.5, 3, 5] };

export function toneFor(key: ColorKey, value: number | null): Tone {
  if (value === null) return 'none';
  const heat = HEAT[key];
  if (heat) return `heat${heat.filter((t) => value >= t).length}` as Tone;
  const strong = STRONG[key] ?? 2;
  const size = Math.abs(value);
  if (size < strong / 40) return 'flat';
  const step = size >= strong ? 3 : size >= strong / 4 ? 2 : 1;
  return `${value > 0 ? 'pos' : 'neg'}${step}` as Tone;
}

export function formatMetric(key: ColorKey, value: number | null): string {
  if (value === null) return '—';
  if (key === 'relVolume') return `${value.toFixed(2)}×`;
  if (key === 'volatilityD') return `${value.toFixed(2)}%`;
  const shown = Number(value.toFixed(2)) || 0;
  return `${shown > 0 ? '+' : ''}${shown.toFixed(2)}%`;
}

export function legendFor(key: ColorKey): { tone: Tone; label: string }[] {
  const heat = HEAT[key];
  const unit = key === 'relVolume' ? '×' : '%';
  if (heat) {
    return [{ tone: 'heat0', label: `under ${heat[0]}${unit}` }, ...heat.map((t, i) => ({ tone: `heat${i + 1}` as Tone, label: `${t}${unit}+` }))];
  }
  const strong = STRONG[key] ?? 2;
  const mid = strong / 4;
  return [
    { tone: 'neg3', label: `−${strong}%` },
    { tone: 'neg2', label: `−${mid}%` },
    { tone: 'neg1', label: 'down' },
    { tone: 'flat', label: 'flat' },
    { tone: 'pos1', label: 'up' },
    { tone: 'pos2', label: `+${mid}%` },
    { tone: 'pos3', label: `+${strong}%` },
  ];
}
