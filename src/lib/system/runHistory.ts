// The public run history is built from the run events of these jobs, so only a deployment that may write that history
// logs them (#921, #998). A local copy pointed at the public site's database must not add to it.

import { isHosted } from '@/lib/deployment-mode';
import { logEvent, type LogEventInput } from './eventLog';
import { statusHistoryWriter } from './sharedData';
import { withTimeout } from './timeout';
import { mayRecordStatus } from './uptimeStore';

export type PublicRunSource = 'cron:status-check' | 'cron:evaluate-alerts' | 'cron:index-corpus';

const PUBLIC_RUN_SOURCES: Readonly<Record<PublicRunSource, true>> = {
  'cron:status-check': true,
  'cron:evaluate-alerts': true,
  'cron:index-corpus': true,
};

const HISTORY_CHECK_TIMEOUT_MS = 3000;

export const isPublicRunSource = (source: string): source is PublicRunSource => Object.hasOwn(PUBLIC_RUN_SOURCES, source);

/** Unknown counts as no: a run left out of the history is better than a stray one in the public site's. */
async function recordsRunHistory(source: PublicRunSource): Promise<boolean> {
  const hosted = isHosted();
  // A self-hosted install runs under `next dev` and still needs the record of its own jobs; the database check keeps
  // the public site's history untouched.
  const selfHostedJob = !hosted && process.env.NODE_ENV === 'development' && source !== 'cron:status-check';
  const writer = selfHostedJob ? 'own' : statusHistoryWriter(hosted);
  return withTimeout(mayRecordStatus(writer), HISTORY_CHECK_TIMEOUT_MS).catch((error: unknown) => {
    console.error('[runHistory] could not check who records the history', error instanceof Error ? error.message : 'unknown error');
    return false;
  });
}

/** `logEvent` for a job listed in the public history: does nothing where this deployment may not write that history. */
export async function logPublicRunEvent(input: LogEventInput & { source: PublicRunSource }): Promise<void> {
  if (await recordsRunHistory(input.source)) await logEvent(input);
}
