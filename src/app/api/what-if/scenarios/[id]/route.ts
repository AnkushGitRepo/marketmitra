import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/currentUserId';
import { deleteScenario } from '@/lib/portfolio/scenarioStore';

const fail = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Not authenticated', 401);
  const { id } = await params;
  try {
    if (!(await deleteScenario(userId, id))) return fail('No such scenario.', 404);
    return NextResponse.json({ success: true, data: { removed: true }, error: null });
  } catch (err) {
    console.error('[what-if] delete failed', err);
    return fail('Could not delete this scenario.', 500);
  }
}
