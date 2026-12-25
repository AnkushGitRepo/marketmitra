import type { KeyboardEvent } from 'react';
import { nextIndex } from '@/lib/a11y/roving';

/**
 * `onKeyDown` for a `role="tablist"` or `role="radiogroup"`: arrows, Home and End move to another choice and select it.
 * Give each choice `tabIndex={selected ? 0 : -1}` so Tab enters and leaves the group as one stop.
 */
export function onRovingKeys(event: KeyboardEvent<HTMLElement>): void {
  const role = (event.target as HTMLElement).getAttribute('role');
  if (role !== 'tab' && role !== 'radio') return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(`[role="${role}"]:not(:disabled)`)];
  const next = nextIndex(event.key, items.indexOf(event.target as HTMLElement), items.length, role === 'tab' ? 'horizontal' : 'both');
  if (next === null) return;
  event.preventDefault();
  items[next].focus();
  items[next].click();
}
