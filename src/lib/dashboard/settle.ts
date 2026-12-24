import { logEvent } from '@/lib/system/eventLog';

/**
 * One source failing must not blank a page of many cards: the value, or the fallback after the failure is written to the system log.
 * `source` names the card for the log; the error text is kept out of the page.
 */
export async function settle<T>(work: Promise<T>, fallback: T, source: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    await logEvent({
      level: 'warn',
      source,
      message: 'A dashboard source failed; its card shows the fallback',
      meta: { error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' },
    }).catch(() => undefined);
    return fallback;
  }
}
