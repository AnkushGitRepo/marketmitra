import { after, NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { deleteNote, NoteTooLongError, updateNote } from '@/lib/notes/userNotes';
import { updateNoteSchema } from '@/lib/notes/schema';
import { removeUserNote, syncUserNote } from '@/lib/rag/userSync';
import { validationMessage } from '@/lib/validation/message';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const parsed = updateNoteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  }

  let note;
  try {
    note = await updateNote(userId, id, parsed.data);
  } catch (err) {
    if (err instanceof NoteTooLongError) return NextResponse.json({ success: false, error: err.message }, { status: 422 });
    throw err;
  }
  if (!note) return NextResponse.json({ success: false, error: 'Note not found' }, { status: 404 });

  after(() => syncUserNote(userId, note));

  return NextResponse.json({ success: true, data: note });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const ok = await deleteNote(userId, id);
  if (!ok) return NextResponse.json({ success: false, error: 'Note not found' }, { status: 404 });

  after(() => removeUserNote(id));

  return NextResponse.json({ success: true, data: { id } });
}
