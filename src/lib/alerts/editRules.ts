// What an edit does to an alert's status. Pure, so the rule is tested without a database.

import type { AlertStatus } from './types';

export interface EditStatusInput {
  /** The status the alert has now. */
  current: AlertStatus;
  /** A status the caller asked for explicitly (pause / resume). */
  requested: Extract<AlertStatus, 'active' | 'paused'> | undefined;
  /** True when the edit changes the alert's parameters. */
  paramsChanged: boolean;
}

/**
 * The status an edit leaves behind, or `null` when the edit does not touch it.
 * An explicit request wins. Changing parameters re-activates a triggered alert so it
 * starts clean, but never un-pauses one the user paused on purpose.
 */
export function statusAfterEdit(input: EditStatusInput): AlertStatus | null {
  if (input.requested !== undefined) return input.requested;
  if (!input.paramsChanged) return null;
  return input.current === 'paused' ? 'paused' : 'active';
}
