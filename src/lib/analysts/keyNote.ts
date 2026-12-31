// What the desk says when there is no AI key (#1044). An analyst with no dossier watches nothing, so no screen may
// say it is being built or queued. Pure: the caller says whether a key can be used.

import type { AnalystStatus } from './types';

export const NO_KEY_NOTE = 'No AI key is saved, so nothing is watching this stock. Add one in Settings.';

const STILL_WORKS = 'You can still use your portfolio, price alerts, the screener and stock pages.';

interface NoteSubject {
  readonly status: AnalystStatus;
  readonly hasDossier: boolean;
  readonly statusNote: string | null;
}

/** The status note to show. The stored one can lag behind: a new analyst has none until the sweep reaches it. */
export function keyAwareNote({ status, hasDossier, statusNote }: NoteSubject, hasKey: boolean): string | null {
  if (status !== 'initializing' || hasDossier) return statusNote;
  if (!hasKey) return NO_KEY_NOTE;
  return /AI key/i.test(statusNote ?? '') ? null : statusNote;
}

/** The Agents page notice, or null. Analysts that already have a dossier still record plain events, so they are not counted. */
export function deskKeyNotice(analysts: ReadonlyArray<{ readonly hasDossier: boolean }>, hasKey: boolean): string | null {
  if (hasKey) return null;
  if (analysts.length === 0) return `No AI key is saved, so no analyst can watch anything yet. ${STILL_WORKS}`;
  const unwatched = analysts.filter((a) => !a.hasDossier).length;
  if (unwatched === 0) return null;
  if (unwatched === analysts.length) return `No AI key is saved, so nothing on this page is being watched. ${STILL_WORKS}`;
  return `No AI key is saved, so ${unwatched} ${unwatched === 1 ? 'stock here is' : 'stocks here are'} not being watched. ${STILL_WORKS}`;
}
