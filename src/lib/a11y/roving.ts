// Arrow-key movement inside a tab list, radio group or menu. Pure.

export type Orientation = 'horizontal' | 'vertical' | 'both';

const STEPS: Record<Orientation, Record<string, 1 | -1>> = {
  horizontal: { ArrowRight: 1, ArrowLeft: -1 },
  vertical: { ArrowDown: 1, ArrowUp: -1 },
  both: { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 },
};

/** The item a key press moves to (wrapping; Home and End jump), or null when the key is not a movement. */
export function nextIndex(key: string, current: number, count: number, orientation: Orientation): number | null {
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = STEPS[orientation][key];
  if (!step) return null;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}
