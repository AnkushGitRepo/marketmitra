import { after, NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { createNote, listNotes } from '@/lib/notes/userNotes';
import { createNoteSchema, listNotesQuerySchema } from '@/lib/notes/schema';
import { syncUserNote } from '@/lib/rag/userSync';
import { withRateLimit } from '@/lib/rateLimit';
import { validationMessage } from '@/lib/validation/message';

export async function GET(request: Request) {
  const userId = await getCurrentUserId({ allowPat: true });
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  const query = listNotesQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return NextResponse.json({ success: false, error: validationMessage(query.error) }, { status: 422 });
  return NextResponse.json({ success: true, data: await listNotes(userId, query.data) });
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const parsed = createNoteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }

  const note = await createNote(userId, parsed.data);
  if (!note) {
    return NextResponse.json(
      { success: false, error: 'Note limit reached (200). Delete some first.' },
      { status: 409 }
    );
  }

  // Index into the user's private corpus layer — best-effort. after() keeps the function alive until it is done.
  after(() => syncUserNote(userId, note));

  return NextResponse.json({ success: true, data: note }, { status: 201 });
}

export const POST = withRateLimit(handlePOST, 'ai');
