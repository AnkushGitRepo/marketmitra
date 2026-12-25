import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listAlerts } from '@/lib/alerts/store';
import { listHoldings } from '@/lib/holdings';
import { listNotes } from '@/lib/notes/userNotes';
import { listPurchaseDates } from '@/lib/tax/dates';
import { listEntries } from '@/lib/conviction/store';
import { listLots } from '@/lib/tax/lotStore';
import { listBooked } from '@/lib/tax/bookedStore';
import { listScenarios } from '@/lib/portfolio/scenarioStore';
import { listCash } from '@/lib/cash/store';
import { listBullion } from '@/lib/bullion/store';
import { listSnapshots } from '@/lib/tradeJournal/store';
import { listWishlists } from '@/lib/wishlists/userWishlists';
import { listConversations, loadMessages } from '@/lib/mitra-chat/conversations';
import { MAX_CONVERSATIONS_PER_USER } from '@/lib/mitra-chat/limits';
import { liveMemoryStore } from '@/lib/mitra-chat/memory/store';
import { liveExperienceStore } from '@/lib/mitra-harness/experience/store';
import { getPreferences } from '@/lib/preferences/store';
import { buildExportDocument, exportFilename } from '@/lib/settings/exportData';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Everything the caller owns, as one JSON download. Secrets (AI key, channel tokens) are never included. */
export async function GET() {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  try {
    const [holdings, notes, memories, experience, alerts, wishlists, tradeJournal, cash, bullion, purchaseDates, bookedGains, scenarios, purchaseLots, conviction, preferences, convos] = await Promise.all([
      listHoldings(userId),
      listNotes(userId),
      liveMemoryStore.list(userId),
      liveExperienceStore.list(userId),
      listAlerts(userId),
      listWishlists(userId),
      listSnapshots(userId),
      listCash(userId),
      listBullion(userId),
      listPurchaseDates(userId),
      listBooked(userId),
      listScenarios(userId),
      listLots(userId),
      listEntries(userId),
      getPreferences(userId),
      listConversations(userId, undefined, MAX_CONVERSATIONS_PER_USER),
    ]);
    const conversations = await Promise.all(
      convos.map(async (conversation) => ({ conversation, messages: await loadMessages(userId, conversation.id) }))
    );
    const now = new Date();
    return new Response(JSON.stringify(buildExportDocument({ holdings, notes, memories, experience, alerts, wishlists, tradeJournal, cash, bullion, purchaseDates, bookedGains, scenarios, purchaseLots, conviction, conversations, preferences }, now), null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${exportFilename(now)}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[export] could not build the export', err instanceof Error ? err.message : 'unknown error');
    return NextResponse.json({ success: false, data: null, error: 'Could not build your export. Please try again.' }, { status: 500 });
  }
}
