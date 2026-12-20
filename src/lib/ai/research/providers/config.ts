// Which providers are on, in what order, and the limits (#607). Everything reads an env object passed in, so it tests without touching process.env.
// Keys: TINYFISH_API_KEY, TAVILY_API_KEY, FIRECRAWL_API_KEY, LANGSEARCH_API_KEY (server only, free plans). With none set nothing here is active
// and Mitra behaves as it did before (keyless search and plain fetch).

import { PROVIDER_IDS, type ProviderId } from './types';

export type Env = Readonly<Record<string, string | undefined>>;

const KEY_NAMES: Readonly<Record<ProviderId, string>> = {
  tinyfish: 'TINYFISH_API_KEY',
  tavily: 'TAVILY_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
  langsearch: 'LANGSEARCH_API_KEY',
};

/** Search: best results first. LangSearch is last because its limits are not published. */
export const DEFAULT_SEARCH_ORDER: readonly ProviderId[] = ['tinyfish', 'tavily', 'firecrawl', 'langsearch'];
/** Page reading: Tavily's extract is cheapest but thin on some news sites; Firecrawl is slowest and 10 requests a minute, so it is last. */
export const DEFAULT_PAGE_ORDER: readonly ProviderId[] = ['tinyfish', 'tavily', 'firecrawl'];

/** Credits at which a provider is rested until next month: a little under its real free allowance (Tavily and Firecrawl: 1,000). */
export const SOFT_CAPS: Readonly<Partial<Record<ProviderId, number>>> = { tavily: 950, firecrawl: 950 };

/** Free allowances that reset at 00:00 UTC every day (TinyFish Search/Fetch on Hobby, LangSearch's daily token allowance). Tavily and Firecrawl reset on a billing day we cannot know. */
export const DAILY_RESET_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>(['tinyfish', 'langsearch']);

export const DEFAULT_USER_DAILY_CAP = 30;
export const SEARCH_DEADLINE_MS = 25_000;
export const PAGE_DEADLINE_MS = 45_000;
export const SEARCH_CALL_MS = 12_000;
export const PAGE_CALL_MS = 20_000;

export function providerKey(env: Env, id: ProviderId): string | null {
  const value = env[KEY_NAMES[id]]?.trim();
  return value ? value : null;
}

/** A comma list such as "tavily,tinyfish" as provider ids; unknown names are ignored and an empty or missing list is the default. */
export function parseOrder(raw: string | undefined, fallback: readonly ProviderId[]): readonly ProviderId[] {
  if (!raw?.trim()) return fallback;
  const seen = new Set<ProviderId>();
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if ((PROVIDER_IDS as readonly string[]).includes(id)) seen.add(id as ProviderId);
  }
  return seen.size > 0 ? [...seen] : fallback;
}

/** The providers that have a key, in order. */
export function activeProviders(env: Env, order: readonly ProviderId[]): readonly ProviderId[] {
  return order.filter((id) => providerKey(env, id) !== null);
}

export function userDailyCap(env: Env): number {
  const raw = env.WEB_PROVIDER_USER_DAILY_CAP;
  if (raw === undefined || raw.trim() === '') return DEFAULT_USER_DAILY_CAP;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_USER_DAILY_CAP;
}
