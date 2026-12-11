// Browser-side calls behind "Add to board" on a stock page (#421). The board is read before anything is written:
// saving an existing entry re-arms its price alert, so a symbol already on the board is never saved again.

export type BoardStatus = 'on_board' | 'off_board' | 'unavailable';

export async function loadBoardStatus(symbol: string): Promise<BoardStatus> {
  try {
    const res = await fetch('/api/conviction');
    if (!res.ok) return 'unavailable';
    const body = (await res.json()) as { data?: readonly { symbol: string }[] };
    if (!Array.isArray(body.data)) return 'unavailable';
    return body.data.some((e) => e.symbol === symbol.toUpperCase()) ? 'on_board' : 'off_board';
  } catch {
    return 'unavailable';
  }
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
