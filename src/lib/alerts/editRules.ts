// What an edit does to an alert's status. Pure, so the rule is tested without a database.

import { isDeepStrictEqual } from 'node:util';
import type { AlertParams, AlertStatus, AlertType } from './types';

export interface ParamsEdit {
  /** True when any parameter differs from what is stored. */
  changed: boolean;
  /** True when an IPO watch's grey-market level moved, so its premium keys must be judged again. */
  dropGmpKeys: boolean;
}

/** What saving `next` over `previous` changes. */
export function paramsEdit(type: AlertType, previous: Omit<AlertParams, 'type'>, next: Omit<AlertParams, 'type'>): ParamsEdit {
  const level = (params: Omit<AlertParams, 'type'>): number | null =>
    (params as { gmpThresholdPct?: number | null }).gmpThresholdPct ?? null;
  return {
    changed: !isDeepStrictEqual(previous, next),
    dropGmpKeys: type === 'ipo_watch' && level(previous) !== level(next),
  };
}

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
