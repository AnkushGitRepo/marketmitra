// The browser's read of GET /api/research/themes, kept out of the component so it tests without a DOM.

import type { ThemeSuggestion } from './themeSuggestions';

export interface SuggestionList {
  readonly options: readonly ThemeSuggestion[];
  readonly failed: boolean;
}

/** The list to show for `query`; null when the request was aborted, so the newer one decides. */
export async function loadThemeSuggestions(query: string, signal: AbortSignal, fetchFn: typeof fetch = fetch): Promise<SuggestionList | null> {
  try {
    const res = await fetchFn(`/api/research/themes?q=${encodeURIComponent(query)}`, { signal });
    if (res.ok) {
      const body = (await res.json()) as { data?: unknown };
      if (Array.isArray(body.data)) return { options: body.data as ThemeSuggestion[], failed: false };
    }
  } catch {
    // Reported through `failed`: typed text still works, the server resolves it.
  }
  return signal.aborted ? null : { options: [], failed: true };
}
