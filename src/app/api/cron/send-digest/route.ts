import { NextResponse } from 'next/server';
import { buildDigestEmail } from '@/emails/emails';
import { pausedJob } from '@/lib/costs/pausedJob';
import { fetchYahooQuoteChunk, fetchYahooTickerQuotes } from '@/lib/dashboard/yahooQuote';
import { getIpos } from '@/lib/dashboard/iposApi';
import { buildDigestInput, indiaDay } from '@/lib/mailings/digest';
import { MailingNotConfigured, sendMailing } from '@/lib/mailings/job';
import { NIFTY50_SYMBOLS } from '@/lib/markets/marketPulse';
import { authorizeCron } from '@/lib/security/cronAuth';

// Daily market digest to users who opted in (#649, ADR 0115). Machine-to-machine: bearer CRON_SECRET. Weekdays only (India), once per India
// day per user; the quotes are fetched once for the whole run, and with no NIFTY 50 level nothing is sent. Free: no AI call.

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const INDEX_TICKERS = ['^NSEI', '^BSESN', '^NSEBANK', '^INDIAVIX'] as const;

async function handle(request: Request) {
  const auth = authorizeCron(request, process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const paused = await pausedJob('cron:send-digest');
  if (paused) return paused;

  const now = new Date();
  const day = indiaDay(now);
  const force = new URL(request.url).searchParams.get('force') === '1';
  if ((day.weekday === 0 || day.weekday === 6) && !force) return NextResponse.json({ success: true, data: { skipped: 'No digest at the weekend.' } });

  const [indexQuotes, stockQuotes, ipos] = await Promise.all([
    fetchYahooTickerQuotes(INDEX_TICKERS),
    fetchYahooQuoteChunk([...NIFTY50_SYMBOLS]),
    getIpos('open').catch(() => []),
  ]);

  try {
    const report = await sendMailing({
      category: 'digest',
      key: `digest:${day.key}`,
      build: ({ recipient, appUrl, contactLine, unsubscribeUrl }) => {
        const input = buildDigestInput({ indexQuotes, stockQuotes, ipos, now, appUrl, firstName: recipient.name, unsubscribeUrl, contactLine });
        return input ? buildDigestEmail(input) : null;
      },
    });
    return NextResponse.json({ success: true, data: { day: day.key, ...report } });
  } catch (err) {
    if (err instanceof MailingNotConfigured) return NextResponse.json({ success: false, error: err.message }, { status: 503 });
    throw err;
  }
}

export const POST = handle;
export const GET = handle;
