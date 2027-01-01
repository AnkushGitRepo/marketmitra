import { NextResponse } from 'next/server';
import { z } from 'zod';
import { buildPromoEmail } from '@/emails/emails';
import { isAdminUser } from '@/lib/auth/admin';
import { getCurrentUserId } from '@/lib/currentUserId';
import { MailingNotConfigured, sendMailing } from '@/lib/mailings/job';
import { mailingAudience } from '@/lib/mailings/audienceQuery';
import { isHosted } from '@/lib/deployment-mode';
import { recordAdminAction } from '@/lib/system/adminAudit';
import { logEvent } from '@/lib/system/eventLog';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Operator-only announcement email (#648, ADR 0115). It goes only to users who opted into "Announcements", needs a real contact line
// (ADR 0040), and is keyed by `campaign`, so sending the same campaign twice mails nobody twice.

const https = z.string().url().refine((u) => u.startsWith('https://'), 'Use an https link');
const bodySchema = z.object({
  campaign: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{2,60}$/, 'Use lowercase letters, digits and dashes'),
  eyebrow: z.string().trim().min(1).max(40),
  headline: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(600),
  ctaLabel: z.string().trim().min(1).max(30),
  ctaUrl: https,
  note: z.string().trim().max(160).optional(),
  preheader: z.string().trim().min(1).max(110),
  heroImageAlt: z.string().trim().min(1).max(100),
  /** Count the audience and render the email without sending anything. */
  dryRun: z.boolean().optional(),
});

const err = (error: string, status: number) => NextResponse.json({ success: false, data: null, error }, { status });

export async function POST(request: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return err('Not authenticated', 401);
  if (!isAdminUser(userId)) return err('Forbidden', 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return err(parsed.error.issues[0]?.message ?? 'Invalid request', 422);
  const { campaign, dryRun, ...copy } = parsed.data;

  if (!process.env.EMAIL_CONTACT_LINE?.trim()) return err('Set EMAIL_CONTACT_LINE to a real postal or contact line before any announcement is sent.', 409);

  if (dryRun) {
    const audience = (await mailingAudience('promo', isHosted() ? undefined : 'local')).length;
    return NextResponse.json({ success: true, data: { dryRun: true, audience } });
  }

  try {
    const report = await sendMailing({
      category: 'promo',
      key: `promo:${campaign}`,
      build: ({ appUrl, contactLine, unsubscribeUrl }) => buildPromoEmail({ appUrl, contactLine, unsubscribeUrl, ...copy }),
    });
    await logEvent({ level: 'info', source: 'email:promo', message: `Announcement "${campaign}": ${report.sent} sent, ${report.failed} failed, ${report.alreadySent} already had it`, meta: { by: userId, campaign } });
    await recordAdminAction({ by: userId, action: 'promo_email_send', meta: { campaign, sent: report.sent, failed: report.failed } });
    return NextResponse.json({ success: true, data: report });
  } catch (e) {
    if (e instanceof MailingNotConfigured) return err(e.message, 503);
    throw e;
  }
}
