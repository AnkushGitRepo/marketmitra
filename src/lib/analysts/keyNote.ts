// What the desk says when there is no AI key (#1044). An analyst with no dossier watches nothing, so no screen may
// say it is being built or queued. Pure: the caller says whether a key can be used, or null when that could not be checked.

import type { AnalystStatus } from './types';

export const NO_KEY_NOTE = 'There is no working AI key, so nothing is watching this stock. Add one in Settings.';

/** Price alerts are named only on the hosted site: a plain self-host has nothing that runs them on a schedule. */
export const stillUsable = (hosted: boolean): string => `your portfolio, ${hosted ? 'price alerts, ' : ''}the screener and stock pages`;

interface NoteSubject {
  readonly status: AnalystStatus;
  readonly hasDossier: boolean;
  readonly statusNote: string | null;
}

/** The status note to show. The stored one can lag behind: a new analyst has none until the sweep reaches it. */
export function keyAwareNote({ status, hasDossier, statusNote }: NoteSubject, hasKey: boolean | null): string | null {
  if (status !== 'initializing' || hasDossier) return statusNote;
  if (hasKey === null) return statusNote;
  if (!hasKey) return NO_KEY_NOTE;
  return /AI key/i.test(statusNote ?? '') ? null : statusNote;
}

/** The Agents page notice, or null. Analysts that already have a dossier still record plain events, so they are not counted. */
export function deskKeyNotice(analysts: ReadonlyArray<{ readonly hasDossier: boolean }>, hasKey: boolean | null, hosted: boolean): string | null {
  if (hasKey !== false) return null;
  const stillWorks = `You can still use ${stillUsable(hosted)}.`;
  if (analysts.length === 0) return `There is no working AI key, so no analyst can watch anything yet. ${stillWorks}`;
  const unwatched = analysts.filter((a) => !a.hasDossier).length;
  if (unwatched === 0) return null;
  if (unwatched === analysts.length) return `There is no working AI key, so nothing on this page is being watched. ${stillWorks}`;
  return `There is no working AI key, so ${unwatched} ${unwatched === 1 ? 'stock here is' : 'stocks here are'} not being watched. ${stillWorks}`;
}
