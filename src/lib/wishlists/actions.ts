// The watchlist changes made from the browser. They never throw: a failure comes back as words to show,
// and `retryable` says whether trying the same request again could help (#915).

export type ListActionResult = { readonly ok: true } | { readonly ok: false; readonly error: string; readonly retryable: boolean };

export interface ListRef {
  readonly id: string;
  readonly name: string;
}

interface Request {
  readonly url: string;
  readonly init: RequestInit;
  /** Shown when the server refuses without saying why. */
  readonly refused: string;
  /** What may not have happened when no answer arrives: the change could still have reached the server. */
  readonly unconfirmed: string;
}

async function send({ url, init, refused, unconfirmed }: Request, fetcher: typeof fetch, goneIsDone = false): Promise<ListActionResult> {
  let res: Response;
  try {
    res = await fetcher(url, init);
  } catch {
    return { ok: false, error: `Could not reach the server, so ${unconfirmed}. Check your connection and try again.`, retryable: true };
  }
  if (res.ok || (goneIsDone && res.status === 404)) return { ok: true };
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  return { ok: false, error: data?.error ?? refused, retryable: res.status >= 500 };
}

export function addToList(list: ListRef, symbol: string, fetcher: typeof fetch = fetch): Promise<ListActionResult> {
  return send(
    {
      url: `/api/watchlists/${list.id}/symbols`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol }) },
      refused: 'Could not add that stock.',
      unconfirmed: `${symbol} may not have been added to “${list.name}”`,
    },
    fetcher,
  );
}

export function removeFromList(list: ListRef, symbol: string, fetcher: typeof fetch = fetch): Promise<ListActionResult> {
  return send(
    {
      url: `/api/watchlists/${list.id}/symbols/${encodeURIComponent(symbol)}`,
      init: { method: 'DELETE' },
      refused: `Could not remove ${symbol}.`,
      unconfirmed: `${symbol} may not have been removed from “${list.name}”`,
    },
    fetcher,
  );
}

/** A list that is already gone counts as deleted, so a retry after a lost answer succeeds. */
export function deleteList(list: ListRef, fetcher: typeof fetch = fetch): Promise<ListActionResult> {
  return send(
    {
      url: `/api/watchlists/${list.id}`,
      init: { method: 'DELETE' },
      refused: 'Could not delete the watchlist.',
      unconfirmed: `“${list.name}” may not have been deleted`,
    },
    fetcher,
    true,
  );
}
