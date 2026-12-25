const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/** What to do with a key pressed while waiting for a new binding. Only "bind" and "cancel" take the key from the page. */
export type CaptureAction = 'pass' | 'leave' | 'cancel' | 'bind';

export function captureAction(key: string, onButton: boolean): CaptureAction {
  if (key === 'Tab') return 'leave';
  if (MODIFIER_KEYS.has(key)) return 'pass';
  if (key === 'Escape') return 'cancel';
  if (onButton && (key === 'Enter' || key === ' ')) return 'pass';
  return 'bind';
}
