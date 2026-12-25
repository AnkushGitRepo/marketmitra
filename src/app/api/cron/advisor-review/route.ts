import { pausedJob } from '@/lib/costs/pausedJob';
import { NextResponse } from 'next/server';
import { isAdvisorEnabled } from '@/lib/advisor/flag';
import { runAdvisorReviewJob } from '@/lib/advisor/journal/reviewJob';
import { authorizeCron } from '@/lib/security/cronAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Thesis monitoring for Mitra Advisor (docs/decisions/0035). LOCAL ONLY: with
// the flag off this is a 404, and it is deliberately NOT registered in
// vercel.json or any GitHub workflow. Run it from your own scheduler, e.g.
//   curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/advisor-review

async function handle(request: Request) {
  if (!isAdvisorEnabled()) return new NextResponse(null, { status: 404 });
  // Same rule as every other cron: no secret configured means the route refuses, not that it is open.
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob('cron:advisor-review');
  if (paused) return paused;
  // Local user only, like the in-process scheduler: the local environment shares the production database, so a sweep of everyone's journal would notify hosted admins from here.
  const summary = await runAdvisorReviewJob('local');
  return NextResponse.json({ success: true, data: summary });
}

export const GET = handle;
export const POST = handle;
