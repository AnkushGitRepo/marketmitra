import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CRITERION_METRICS } from '@/lib/analysts/criteria';
import { realDeps } from '@/lib/analysts/deps';
import { breachEvidence } from '@/lib/analysts/evidence';
import { loadSignalBundle } from '@/lib/ai/stockSignalsServer';
import { initiate } from '@/lib/analysts/engine';
import { keyAwareNote } from '@/lib/analysts/keyNote';
import { getUserAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { tryClaimAnalyst } from '@/lib/analysts/inFlight';
import { applyMemoryAction } from '@/lib/analysts/memory';
import { deleteAnalyst, getAnalyst, getMemory, listJournal, setStatus, updateCriterion, updateMemory } from '@/lib/analysts/store';
import { getCurrentUserId } from '@/lib/currentUserId';
import { withRateLimit } from '@/lib/rateLimit';
import { logEvent } from '@/lib/system/eventLog';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';
// Building a dossier is one model call, and a thinking model can take a minute.
export const maxDuration = 120;

type Ctx = { params: Promise<{ symbol: string }> };
const patchSchema = z.union([
  z.object({ status: z.enum(['active', 'paused']) }),
  z.object({ criterion: z.object({ id: z.enum(CRITERION_METRICS), action: z.enum(['enable', 'disable', 'remove']) }) }),
  // The user's own edits to what the analyst remembers (#612). Text is clipped and cleaned again in the memory module.
  z.object({
    memory: z.discriminatedUnion('action', [
      z.object({ action: z.literal('add'), text: z.string().trim().min(1).max(600) }),
      z.object({ action: z.literal('edit'), id: z.string().min(1).max(64), text: z.string().trim().min(1).max(600) }),
      z.object({ action: z.literal('remove'), id: z.string().min(1).max(64) }),
      z.object({ action: z.literal('removeQuestion'), index: z.number().int().min(0).max(100) }),
      z.object({ action: z.literal('removeDelta'), id: z.string().min(1).max(64) }),
    ]),
  }),
]);

const analyzeSchema = z.object({ action: z.literal('analyze') });

const unauthorized = () => NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });

export async function GET(_request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return unauthorized();
  const { symbol } = await params;
  const analyst = await getAnalyst(userId, symbol);
  if (!analyst) return NextResponse.json({ success: false, error: 'No analyst for this stock' }, { status: 404 });
  const [journal, memory] = await Promise.all([listJournal(userId, symbol), getMemory(userId, symbol)]);
  // What caused each breached criterion (#617). Best effort: without the live figures the dossier simply shows no evidence.
  const breached = (analyst.criteria ?? []).filter((c) => c.enabled && c.breached);
  const bundle = breached.length > 0 ? await loadSignalBundle(analyst.symbol).catch(() => null) : null;
  const evidence = bundle ? Object.fromEntries(breached.map((c) => [c.metric, breachEvidence(c, bundle.signals, bundle.raw.news)])) : {};
  // Only a waiting analyst's note depends on the key (#1044).
  const waiting = analyst.status === 'initializing' && analyst.dossier === null;
  const hasAiKey = waiting ? await resolveHasAiKey(getUserAiConfig(userId)) : true;
  return NextResponse.json({
    success: true,
    data: {
      symbol: analyst.symbol,
      source: analyst.source,
      status: analyst.status,
      statusNote: keyAwareNote({ status: analyst.status, hasDossier: analyst.dossier !== null, statusNote: analyst.statusNote }, hasAiKey),
      dossier: analyst.dossier,
      criteria: analyst.criteria,
      lastCheckedAt: analyst.lastCheckedAt?.toISOString() ?? null,
      journal,
      memory,
      breachEvidence: evidence,
    },
  });
}

// Pause or resume, switch one of the thesis criteria on or off or remove it, or edit what the analyst remembers. Resuming an analyst that never built its dossier sends it back to initializing.
export async function PATCH(request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return unauthorized();
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: validationMessage(parsed.error) }, { status: 422 });
  const { symbol } = await params;
  if ('memory' in parsed.data) {
    if (!(await getAnalyst(userId, symbol))) return NextResponse.json({ success: false, error: 'No analyst for this stock' }, { status: 404 });
    const action = parsed.data.memory;
    try {
      const { after } = await updateMemory(userId, symbol, (current) => applyMemoryAction(current, action, new Date()));
      return NextResponse.json({ success: true, data: { symbol: symbol.toUpperCase(), memory: after } });
    } catch (err) {
      await logEvent({ level: 'warn', source: 'analysts:memory', message: 'A memory edit could not be saved', meta: { symbol, error: err instanceof Error ? err.message : String(err) } }).catch(() => undefined);
      return NextResponse.json({ success: false, error: 'Could not save that change. Try again.' }, { status: 500 });
    }
  }
  if ('criterion' in parsed.data) {
    const { id, action } = parsed.data.criterion;
    const criteria = await updateCriterion(userId, symbol, id, action);
    if (!criteria) return NextResponse.json({ success: false, error: 'No such criterion for this analyst' }, { status: 404 });
    return NextResponse.json({ success: true, data: { symbol: symbol.toUpperCase(), criteria } });
  }
  const analyst = await getAnalyst(userId, symbol);
  if (!analyst) return NextResponse.json({ success: false, error: 'No analyst for this stock' }, { status: 404 });
  const next = parsed.data.status === 'active' && analyst.dossier === null ? 'initializing' : parsed.data.status;
  await setStatus(userId, symbol, next, null);
  return NextResponse.json({ success: true, data: { symbol: analyst.symbol, status: next } });
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return unauthorized();
  const { symbol } = await params;
  const removed = await deleteAnalyst(userId, symbol);
  if (!removed) return NextResponse.json({ success: false, error: 'No analyst for this stock' }, { status: 404 });
  return NextResponse.json({ success: true, data: { symbol: symbol.toUpperCase(), removed: true } });
}

/**
 * "Analyze now", "Retry" and "Generate dossier": builds this analyst's dossier immediately instead of waiting for the scheduled sweep. It is the same
 * initiation the worker runs, so it uses the user's own key and counts against the daily cap. A paused analyst can be built this way (#194).
 */
async function handlePOST(request: Request, { params }: Ctx) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return unauthorized();
  if (!analyzeSchema.safeParse(await request.json().catch(() => null)).success) return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 422 });
  const { symbol } = await params;
  const analyst = await getAnalyst(userId, symbol);
  if (!analyst) return NextResponse.json({ success: false, error: 'No analyst for this stock' }, { status: 404 });
  if (analyst.dossier) return NextResponse.json({ success: false, error: 'This analyst already has its dossier.' }, { status: 409 });
  const release = await tryClaimAnalyst(userId, analyst.symbol);
  if (!release) {
    return NextResponse.json({ success: false, error: 'This analyst is already being built.' }, { status: 409 });
  }
  try {
    // Read again under the claim: a run that finished a moment ago must not be paid for a second time.
    const fresh = await getAnalyst(userId, symbol);
    if (!fresh || fresh.dossier) return NextResponse.json({ success: false, error: 'This analyst already has its dossier.' }, { status: 409 });
    const result = await initiate(fresh, realDeps());
    if (result === 'initiated') return NextResponse.json({ success: true, data: { symbol: analyst.symbol, result } });
    if (result === 'deferred') return NextResponse.json({ success: false, error: "Today's AI budget for analysts is used up. It resets tomorrow." }, { status: 409 });
    if (result === 'needs_key') return NextResponse.json({ success: false, error: 'no_ai_key' }, { status: 400 });
    const after = await getAnalyst(userId, symbol);
    return NextResponse.json({ success: false, error: after?.statusNote ?? 'The analyst could not finish the dossier. Try again.' }, { status: 502 });
  } catch {
    return NextResponse.json({ success: false, error: 'Could not build the dossier. Try again.' }, { status: 500 });
  } finally {
    await release();
  }
}

export const POST = withRateLimit(handlePOST as Parameters<typeof withRateLimit>[0], 'ai');
