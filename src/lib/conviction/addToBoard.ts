import { entryKey, normalizeSymbol } from './board';
import type { EntryKind } from './schema';

// Browser-side calls behind "Add to board" on the stock and screener pages (#421). The board is read before anything is written:
// saving an existing entry re-arms its price alert, so a symbol already on the board is never saved again.

export type BoardStatus = 'on_board' | 'off_board' | 'unavailable';

/** The entry keys on the board (see `entryKey`), or null when it cannot be read (signed out, or an error). */
export async function loadBoardSymbols(): Promise<ReadonlySet<string> | null> {
  try {
    const res = await fetch('/api/conviction');
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: readonly { kind?: EntryKind; symbol: string }[] };
    return Array.isArray(body.data) ? new Set(body.data.map(entryKey)) : null;
  } catch {
    return null;
  }
}

export async function loadBoardStatus(symbol: string, kind: EntryKind = 'stock'): Promise<BoardStatus> {
  const symbols = await loadBoardSymbols();
  if (!symbols) return 'unavailable';
  return symbols.has(entryKey({ kind, symbol: normalizeSymbol(kind, symbol) })) ? 'on_board' : 'off_board';
}

/** Null on success, otherwise a message to show. */
export async function addToBoard(symbol: string, kind: EntryKind = 'stock'): Promise<string | null> {
  try {
    const res = await fetch('/api/conviction', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(kind === 'stock' ? { symbol } : { kind, symbol }),
    });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? 'Could not add it to the board.';
  } catch {
    return 'Could not reach the server. Try again.';
  }
}
