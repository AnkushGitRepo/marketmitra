// Browser-side calls behind "Add to board" on the stock and screener pages (#421). The board is read before anything is written:
// saving an existing entry re-arms its price alert, so a symbol already on the board is never saved again.

export type BoardStatus = 'on_board' | 'off_board' | 'unavailable';

/** The symbols on the board, or null when it cannot be read (signed out, or an error). */
export async function loadBoardSymbols(): Promise<ReadonlySet<string> | null> {
  try {
    const res = await fetch('/api/conviction');
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly { symbol: string }[] };
    return Array.isArray(body.data) ? new Set(body.data.map((e) => e.symbol)) : null;
  } catch {
    return null;
  }
}

export async function loadBoardStatus(symbol: string): Promise<BoardStatus> {
  const symbols = await loadBoardSymbols();
  if (!symbols) return 'unavailable';
  return symbols.has(symbol.toUpperCase()) ? 'on_board' : 'off_board';
}

/** Null on success, otherwise a message to show. */
export async function addToBoard(symbol: string): Promise<string | null> {
  try {
    const res = await fetch('/api/conviction', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? 'Could not add it to the board.';
  } catch {
    return 'Could not reach the server. Try again.';
  }
}
