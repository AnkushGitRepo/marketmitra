// The IPO brief cache key and its read for the page (#284). The route and the page must agree on the key, so it lives in one place.

import { getCachedInsights } from '@/lib/insights';
import { logEvent } from '@/lib/system/eventLog';

/** The shared guarded brief is stored under the slug with no user; an unrestricted brief (ADR 0054, 0070) under the user and a suffixed key. */
export function ipoBriefCacheKey(slug: string, userId: string | null): { key: string; userId: string | null } {
  return userId === null ? { key: slug, userId: null } : { key: `${slug}:unrestricted`, userId };
}

/**
 * The latest stored brief per slug, whatever its age (the card has a Refresh), for the initial render. An unrestricted viewer sees their own
 * brief when they have one and otherwise the shared guarded one, which never carries a verdict.
 */
export interface CachedIpoBrief {
  content: string;
  /** ISO time it was written, shown on the card so old figures are not read as current (#573). */
  generatedAt: string;
}

export async function getCachedIpoBriefs(slugs: readonly string[], unrestrictedUserId: string | null): Promise<Record<string, CachedIpoBrief>> {
  if (slugs.length === 0) return {};
  try {
    const [sharedMap, ownMap] = await Promise.all([
      getCachedInsights('ipo', slugs, null),
      unrestrictedUserId
        ? getCachedInsights(
            'ipo',
            slugs.map((slug) => ipoBriefCacheKey(slug, unrestrictedUserId).key),
            unrestrictedUserId
          )
        : Promise.resolve(new Map()),
    ]);
    const out: Record<string, CachedIpoBrief> = {};
    for (const slug of slugs) {
      const own = unrestrictedUserId ? ownMap.get(ipoBriefCacheKey(slug, unrestrictedUserId).key) : undefined;
      const insight = own ?? sharedMap.get(slug);
      if (insight) {
        out[slug] = { content: insight.content, generatedAt: insight.generatedAt.toISOString() };
      }
    }
    return out;
  } catch (err) {
    await logEvent({ level: 'warn', source: 'ipos:briefs', message: 'Could not read cached IPO briefs', meta: { error: err instanceof Error ? err.message : 'unknown' } });
    return {};
  }
}
