import { isHosted } from '@/lib/deployment-mode';
import { getEmailAlertSettings, getNotificationChannelSettings, recordAlertEmailResult } from '@/lib/userSettings';
import { maskEmail } from '@/lib/email/send';
import { logEvent } from '@/lib/system/eventLog';
import { decideEmailRoute, describeEmailSkip, type EmailRoute, type EmailSkipReason } from './emailPolicy';
import { emailConfigured, sendEmail, sendSlack, sendTelegram, sendWebhook, sendWhatsapp } from './channels';
import { insertNotification } from './store';
import type { ChannelResult, DeliveryChannel, Notification, NotificationPayload } from './types';

export interface ChannelConfig {
  /** External email recipient, or false/undefined to skip email. */
  email?: string | false;
  /** Why email is not being sent, when it is not (recorded so the user can see it). */
  emailSkipped?: EmailSkipReason;
  /** Given to the email provider so that a repeat of the same message is not delivered twice. */
  emailKey?: string;
  /** External webhook URL, or false/undefined to skip. */
  webhook?: string | false;
  /** Slack incoming-webhook URL, or false/undefined to skip. */
  slack?: string | false;
  /** Telegram bot token + chat id, or false/undefined to skip. */
  telegram?: { botToken: string; chatId: string } | false;
  /** A user-supplied relay webhook that forwards to WhatsApp, or false/undefined to skip. */
  whatsapp?: string | false;
}

export interface DeliveryOutcome {
  notification: Notification;
  results: ChannelResult[];
}

/**
 * The single fan-out point for every notification in the app (ADR 0014 §2,
 * extended by ADR 0028 with per-user Slack/Telegram/WhatsApp channels).
 * Always writes the in-app record; then delivers to whichever external
 * channels are configured. Never throws for a channel failure — a bad
 * webhook or missing email provider must not lose the notification.
 */
export async function deliverNotification(
  userId: string,
  payload: NotificationPayload,
  channels: ChannelConfig = {}
): Promise<DeliveryOutcome> {
  const notification = await insertNotification(userId, payload);
  // From here nothing throws: the alert cycle retries only when the in-app record was never written (#657).
  const results: ChannelResult[] = [{ channel: 'in_app', status: 'sent' }];
  const send = async (channel: DeliveryChannel, run: () => Promise<ChannelResult>): Promise<ChannelResult> => {
    const result = await run().catch((): ChannelResult => ({ channel, status: 'error', detail: 'delivery failed' }));
    results.push(result);
    return result;
  };

  const { email, emailSkipped, emailKey, webhook, slack, telegram, whatsapp } = channels;
  if (email) {
    const result = await send('email', () => (emailKey ? sendEmail(email, payload, { idempotencyKey: emailKey }) : sendEmail(email, payload)));
    await bestEffort(() => recordEmailOutcome(userId, email, result));
  } else if (emailSkipped) {
    await bestEffort(() => recordAlertEmailResult(userId, { status: 'skipped', detail: describeEmailSkip(emailSkipped) }));
  }
  if (webhook) await send('webhook', () => sendWebhook(webhook, payload));
  if (slack) await send('slack', () => sendSlack(slack, payload));
  if (telegram) await send('telegram', () => sendTelegram(telegram.botToken, telegram.chatId, payload));
  if (whatsapp) await send('whatsapp', () => sendWhatsapp(whatsapp, payload));

  // Email failures are logged above; the other channels would otherwise fail without a trace.
  for (const failure of results.filter((r) => r.status === 'error' && r.channel !== 'email')) {
    await bestEffort(() =>
      logEvent({ level: 'warn', source: 'alerts:delivery', message: `${failure.channel} delivery failed: ${failure.detail ?? 'unknown error'}` })
    );
  }

  return { notification, results };
}

/**
 * Email alone, for a second try of a send that failed: the in-app record and the chat channels already had their turn. Records the
 * outcome like the fan-out does, and never throws for a failed send.
 */
export async function deliverEmail(userId: string, payload: NotificationPayload, to: string, emailKey: string): Promise<ChannelResult> {
  const result = await sendEmail(to, payload, { idempotencyKey: emailKey }).catch((): ChannelResult => ({ channel: 'email', status: 'error', detail: 'delivery failed' }));
  await bestEffort(() => recordEmailOutcome(userId, to, result));
  return result;
}

/** Bookkeeping after a send: its failure must not make the caller send again. */
async function bestEffort(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    await logEvent({ level: 'error', source: 'alerts:delivery', message: `could not record a delivery outcome: ${reason}` });
  }
}

/**
 * A user's external channels — their own saved Slack/Telegram/WhatsApp/
 * custom-webhook settings (ADR 0028), falling back, in self-host mode only, to the
 * deployment-wide `ALERT_WEBHOOK_URL` for the generic webhook slot only (so a self-hoster
 * who's set that env var still gets it with zero per-user setup, same as
 * before ADR 0028). Email is unchanged from ADR 0014: hosted mode resolves
 * the Clerk user's primary address, self-host uses `ALERT_EMAIL_TO` —
 * either way only once `emailConfigured()`.
 */
export async function resolveChannels(userId: string): Promise<ChannelConfig> {
  const stored = await getNotificationChannelSettings(userId).catch(() => null);

  // The operator-wide URL is a self-host convenience. On a hosted deployment it would receive every user's alerts.
  const operatorWebhook = isHosted() ? undefined : process.env.ALERT_WEBHOOK_URL;
  const webhook = stored?.customWebhookUrl || operatorWebhook || false;
  const slack = stored?.slackWebhookUrl || false;
  const telegram =
    stored?.telegramBotToken && stored?.telegramChatId
      ? { botToken: stored.telegramBotToken, chatId: stored.telegramChatId }
      : false;
  const whatsapp = stored?.whatsappWebhookUrl || false;

  const route = await resolveEmailRoute(userId);
  const email = route.kind === 'send' ? route.to : false;
  const emailSkipped = route.kind === 'skip' ? route.reason : undefined;

  return { email, emailSkipped, webhook, slack, telegram, whatsapp };
}

/** The address alert emails go to: the Clerk primary email when hosted, `ALERT_EMAIL_TO` when self-hosting. */
export async function resolveAlertEmailAddress(userId: string): Promise<string | null> {
  if (isHosted()) return resolveClerkEmail(userId);
  return process.env.ALERT_EMAIL_TO?.trim() || null;
}

/** Whether an alert email will be sent, to which address, or why not. Reads the user's setting (on by default). */
export async function resolveEmailRoute(userId: string): Promise<EmailRoute> {
  const { enabled } = await getEmailAlertSettings(userId).catch(() => ({ enabled: true }));
  const providerConfigured = emailConfigured();
  // Only look the address up when it could be used: a hosted lookup is a network call.
  const address = enabled && providerConfigured ? await resolveAlertEmailAddress(userId) : null;
  return decideEmailRoute({ enabled, providerConfigured, address });
}

/** Records the outcome for the user and logs a failure. */
async function recordEmailOutcome(userId: string, to: string, result: ChannelResult): Promise<void> {
  if (result.status === 'sent') return void (await recordAlertEmailResult(userId, { status: 'sent', detail: null }));
  if (result.status === 'skipped') return void (await recordAlertEmailResult(userId, { status: 'skipped', detail: result.detail ?? null }));
  await recordAlertEmailResult(userId, { status: 'failed', detail: result.detail ?? 'unknown error' });
  await logEvent({ level: 'error', source: 'alerts:email', message: `Alert email to ${maskEmail(to)} failed: ${result.detail ?? 'unknown error'}` });
}

async function resolveClerkEmail(userId: string): Promise<string | null> {
  try {
    const { clerkClient } = await import('@clerk/nextjs/server');
    const client = await clerkClient();
    const user = await client.users.getUser(userId);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
    return primary?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null;
  } catch {
    return null;
  }
}
