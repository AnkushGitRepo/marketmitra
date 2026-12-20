// What the chain tells the maintainer (#607). Only the moments that need a human or explain a gap: a provider spent, rate limited or refused our
// key, or stopped just short of its monthly limit. Skipping a resting provider, an empty answer or a timeout is routine and stays quiet.
// The message carries the provider and the outcome only: never the query, an address, a user or a key.

import { isHosted } from '@/lib/deployment-mode';
import type { AttemptOutcome } from './chain';
import type { ProviderId } from './types';

export type ProviderEventLevel = 'warn' | 'error';

const LEVELS: Readonly<Partial<Record<AttemptOutcome | 'soft_cap', ProviderEventLevel>>> = {
  exhausted: 'warn',
  rate_limited: 'warn',
  soft_cap: 'warn',
  bad_key: 'error',
};

const MESSAGES: Readonly<Record<string, string>> = {
  exhausted: 'is out of credits; resting it and using the next service',
  rate_limited: 'is rate limited; resting it briefly and using the next service',
  soft_cap: 'reached its monthly soft cap; resting it until next month',
  bad_key: 'refused our API key (check the key in the server environment); resting it for hours',
};

/** The level to report an outcome at, or null when it is routine. */
export function providerEventLevel(outcome: AttemptOutcome | 'soft_cap'): ProviderEventLevel | null {
  return LEVELS[outcome] ?? null;
}

export function providerEventMessage(provider: ProviderId, outcome: AttemptOutcome | 'soft_cap'): string {
  return `${provider} ${MESSAGES[outcome] ?? outcome}`;
}

/** Hosted: the /system Logs feed. Elsewhere: the server console, because a local run shares the production database and must not write to it. */
export function reportProviderEvent(event: { provider: ProviderId | null; outcome: AttemptOutcome | 'soft_cap' }): void {
  const level = providerEventLevel(event.outcome);
  if (!level || !event.provider) return;
  const message = providerEventMessage(event.provider, event.outcome);
  if (!isHosted()) {
    console.warn(`[web-access] ${message}`);
    return;
  }
  void import('@/lib/system/eventLog').then((m) => m.logEvent({ level, source: 'web-access', message, meta: { provider: event.provider, outcome: event.outcome } })).catch(() => {});
}
