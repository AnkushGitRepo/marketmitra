import { NextResponse } from 'next/server';
import { GRIDFS_USER_DATA, USER_DATA } from '@/lib/account/userDataRegistry';
import { getCurrentUserId } from '@/lib/currentUserId';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';
import { exportChunks, exportFilename } from '@/lib/settings/exportData';
import { conversationItems, fileItems, loadSections } from '@/lib/settings/exportSources';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Sends the pieces as they are produced. A failure midway breaks the download instead of ending it as if complete. */
function toStream(chunks: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (err) {
        console.error('[export] failed while sending', err instanceof Error ? err.message : 'unknown error');
        controller.error(err);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

/** Everything the caller owns, as one JSON download (ADR 0123). Stored credentials are never included. */
export async function GET(req: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  const budget = await checkRateLimit(req, 'export', { userId });
  if (!budget.ok) return rateLimitResponse(budget);
  try {
    const [sections, conversations, files] = await Promise.all([loadSections(userId), conversationItems(userId), fileItems(userId)]);
    const now = new Date();
    const lists = { [USER_DATA.mitraConversations.field]: conversations, [GRIDFS_USER_DATA.mitraFiles.field]: files };
    return new Response(toStream(exportChunks({ sections, lists }, now)), {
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
