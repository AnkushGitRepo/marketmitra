import { NextResponse } from 'next/server';
import { buildMitraSummaryEmail } from '@/emails/emails';
import { pausedJob } from '@/lib/costs/pausedJob';
import { indiaDay } from '@/lib/mailings/digest';
import { MailingNotConfigured, sendMailing } from '@/lib/mailings/job';
import { loadMitraWeek } from '@/lib/mailings/mitraStats';
import { buildMitraSummaryInput, weekWindow } from '@/lib/mailings/mitraSummary';
import { authorizeCron } from '@/lib/security/cronAuth';

// Weekly Mitra summary to users who opted in (#649, ADR 0115). Machine-to-machine: bearer CRON_SECRET. Mondays (India) only, once per week
// per user, and a user with no question and no alert that week gets nothing. Free: no AI call.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob('cron:send-mitra-summary');
  if (paused) return paused;

  const now = new Date();
  const force = new URL(request.url).searchParams.get('force') === '1';
  if (indiaDay(now).weekday !== 1 && !force) return NextResponse.json({ success: true, data: { skipped: 'The summary goes out on Mondays.' } });
  const window = weekWindow(now);

  try {
    const report = await sendMailing({
      category: 'mitra_summary',
      key: `mitra-summary:${window.key}`,
      build: async ({ userId, recipient, appUrl, contactLine, unsubscribeUrl }) => {
        const week = await loadMitraWeek(userId, window.since, window.until);
        const input = buildMitraSummaryInput({ week, now, appUrl, firstName: recipient.name, unsubscribeUrl, contactLine });
        return input ? buildMitraSummaryEmail(input) : null;
      },
    });
    return NextResponse.json({ success: true, data: { week: window.label, ...report } });
  } catch (err) {
    if (err instanceof MailingNotConfigured) return NextResponse.json({ success: false, error: err.message }, { status: 503 });
    throw err;
  }
}

export const POST = handle;
export const GET = handle;
