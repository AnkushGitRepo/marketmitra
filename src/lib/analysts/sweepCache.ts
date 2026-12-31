// Several users can hold the same stock, so one sweep reads each stock's data once (#750). Lives only as long as the sweep.

import type { EngineDeps } from './engine';

/** Keeps each answer by symbol, and forgets a failed or empty one so the next analyst asks again. */
function bySymbol<T>(load: (symbol: string) => Promise<T>, isEmpty: (value: T) => boolean): (symbol: string) => Promise<T> {
  const cache = new Map<string, Promise<T>>();
  return (symbol) => {
    const known = cache.get(symbol);
    if (known) return known;
    const asked = load(symbol);
    cache.set(symbol, asked);
    void asked.then(
      (value) => void (isEmpty(value) && cache.delete(symbol)),
      () => void cache.delete(symbol)
    );
    return asked;
  };
}

export function withSweepCache(deps: EngineDeps): EngineDeps {
  return {
    ...deps,
    loadData: bySymbol((symbol) => deps.loadData(symbol), (bundle) => bundle === null),
    loadDocuments: bySymbol((symbol) => deps.loadDocuments(symbol), (docs) => docs.length === 0),
  };
}
