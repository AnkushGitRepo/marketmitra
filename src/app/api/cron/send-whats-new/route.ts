import { NextResponse } from 'next/server';
import { buildWhatsNewEmail } from '@/emails/emails';
import { pausedJob } from '@/lib/costs/pausedJob';
import { MailingNotConfigured, sendMailing } from '@/lib/mailings/job';
import { latestAnnounceable, whatsNewFromRelease } from '@/lib/mailings/whatsNew';
import { loadChangelogView } from '@/lib/release/loadChangelog';
import { authorizeCron } from '@/lib/security/cronAuth';

// "What's new" email, once per published release, to users who opted in (#648, ADR 0115). Machine-to-machine: bearer CRON_SECRET.
// Run it daily: it mails nobody unless the newest release is under two weeks old, and the ledger key (the version) stops repeats.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob('cron:send-whats-new');
  if (paused) return paused;

  const release = latestAnnounceable(loadChangelogView().releases, new Date());
  if (!release) return NextResponse.json({ success: true, data: { skipped: 'No release in the last two weeks.' } });
  const content = whatsNewFromRelease(release);

  try {
    const report = await sendMailing({
      category: 'whats_new',
      key: `whats-new:${release.version}`,
      build: ({ appUrl, contactLine, unsubscribeUrl }) =>
        buildWhatsNewEmail({
          appUrl,
          contactLine,
          unsubscribeUrl,
          ...content,
          heroImage: 'hero-whatsnew.png',
          heroImageAlt: 'What’s new in MarketMitra',
          featureUrl: `${appUrl}/changelog`,
          changelogUrl: `${appUrl}/changelog`,
        }),
    });
    return NextResponse.json({ success: true, data: { version: release.version, ...report } });
  } catch (err) {
    if (err instanceof MailingNotConfigured) return NextResponse.json({ success: false, error: err.message }, { status: 503 });
    throw err;
  }
}

export const POST = handle;
export const GET = handle;
