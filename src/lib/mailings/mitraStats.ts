import { getDb } from '@/lib/mongodb';
import { listHoldings } from '@/lib/holdings';
import { listWishlists } from '@/lib/wishlists/userWishlists';
import type { MitraWeek } from './mitraSummary';

// Reads one user's week for the Mitra summary (ADR 0115, #649): questions asked, alerts that fired, and the size of the portfolio and watchlists.

const RECENT = 10;

interface MessageRow {
  readonly createdAt: Date;
  readonly message: { readonly parts?: ReadonlyArray<{ readonly type: string; readonly text?: string }> };
}

const textOf = (row: MessageRow): string =>
  (row.message.parts ?? [])
    .filter((p) => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join(' ');

export async function loadMitraWeek(userId: string, since: Date, until: Date): Promise<MitraWeek> {
  const db = await getDb();
  const inWindow = { $gte: since, $lt: until };
  const [questionRows, alertsTriggered, holdings, wishlists] = await Promise.all([
    db
      .collection<MessageRow>('mitraMessages')
      .find({ userId, 'message.role': 'user', createdAt: inWindow }, { projection: { createdAt: 1, 'message.parts': 1 } })
      .sort({ createdAt: -1 })
      .limit(500)
      .toArray(),
    db.collection('notifications').countDocuments({ userId, kind: 'alert', createdAt: inWindow }),
    listHoldings(userId),
    listWishlists(userId),
  ]);
  const asked = questionRows.map((r) => ({ text: textOf(r), at: r.createdAt })).filter((q) => q.text.trim().length > 0);
  return {
    questions: asked.length,
    recentQuestions: asked.slice(0, RECENT),
    alertsTriggered,
    holdings: holdings.length,
    watchlistSymbols: wishlists.reduce((sum, w) => sum + w.symbols.length, 0),
  };
}
