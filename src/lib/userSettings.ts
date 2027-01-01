import { getDb } from '@/lib/mongodb';
import { encrypt, openSecret, secretContext } from '@/lib/crypto';

import type { AiProvider } from '@/lib/ai/providerCatalog';
import { normalisePrefs, type MailingCategory, type MailingPrefs } from '@/lib/mailings/categories';

export type { AiProvider };

export interface AiSettings {
  provider: AiProvider;
  /** Decrypted — only ever returned server-side. */
  apiKey: string;
  model: string | null;
  updatedAt: Date;
}

/** What the settings page shows — never the key itself. */
export interface AiSettingsView {
  provider: AiProvider;
  model: string | null;
  /** Last 4 chars, for "…, ends ••••ab12". */
  keyHint: string;
  updatedAt: Date;
}

/** Per-user notification delivery channels (ADR 0028 amendment — alerts §2
 * originally shipped a single operator-wide `ALERT_WEBHOOK_URL`; this lets
 * each user wire their own Slack/Telegram/WhatsApp/custom webhook without
 * redeploying anything). All values are encrypted at rest, same as the BYO
 * AI key above — a webhook URL or bot token is a credential too. */
export interface NotificationChannelSettings {
  slackWebhookUrl: string | null;
  telegramBotToken: string | null;
  /** Not secret on its own (no token attached) — stored in the clear. */
  telegramChatId: string | null;
  whatsappWebhookUrl: string | null;
  customWebhookUrl: string | null;
  /** Channels with a stored value that can no longer be decrypted. */
  unreadable: readonly ChannelName[];
  updatedAt: Date | null;
}

type ChannelName = 'slack' | 'telegram' | 'whatsapp' | 'webhook';

interface ChannelState {
  configured: boolean;
  needsReentry: boolean;
}

export interface NotificationChannelSettingsView {
  slack: ChannelState;
  telegram: ChannelState & { chatId: string | null };
  whatsapp: ChannelState;
  webhook: ChannelState;
  updatedAt: Date | null;
}

interface UserSettingsDoc {
  userId: string;
  aiProvider?: AiProvider;
  aiKeyEnc?: string;
  aiModel?: string | null;
  slackWebhookEnc?: string | null;
  telegramBotTokenEnc?: string | null;
  telegramChatId?: string | null;
  whatsappWebhookEnc?: string | null;
  customWebhookEnc?: string | null;
  channelsUpdatedAt?: Date | null;
  /** Default true (a fresh doc / missing field reads as enabled) — every
   * newly added holding gets a default trailing-stop + drawdown-watch pair
   * unless the user explicitly turns this off. */
  autoGuardrailsEnabled?: boolean;
  /** Whether a triggered alert is also emailed. Default true: an absent field reads as on. */
  emailAlertsEnabled?: boolean;
  /** The outcome of the most recent alert email attempt, so the user can see why one did not arrive. */
  lastAlertEmail?: { at: Date; status: AlertEmailStatus; detail: string | null };
  /** Which optional emails the user opted into (digest, Mitra summary, what's new, announcements). Absent or false means off (ADR 0115). */
  mailingPrefs?: Record<string, boolean>;
  updatedAt: Date;
}

export type AlertEmailStatus = 'sent' | 'failed' | 'skipped';

export interface AlertEmailResult {
  readonly at: Date;
  readonly status: AlertEmailStatus;
  readonly detail: string | null;
}

async function collection() {
  const db = await getDb();
  return db.collection<UserSettingsDoc>('userSettings');
}

export async function getAiSettings(userId: string): Promise<AiSettings | null> {
  const doc = await (await collection()).findOne({ userId });
  if (!doc?.aiKeyEnc || !doc.aiProvider) return null;
  const apiKey = openSecret(doc.aiKeyEnc, userId, 'aiKey');
  if (apiKey === null) return null;
  return {
    provider: doc.aiProvider,
    apiKey,
    model: doc.aiModel ?? null,
    updatedAt: doc.updatedAt,
  };
}

export async function getAiSettingsView(userId: string): Promise<AiSettingsView | null> {
  const s = await getAiSettings(userId);
  if (!s) return null;
  return {
    provider: s.provider,
    model: s.model,
    keyHint: s.apiKey.slice(-4),
    updatedAt: s.updatedAt,
  };
}

export async function setAiSettings(
  userId: string,
  input: { provider: AiProvider; apiKey: string; model?: string | null }
): Promise<void> {
  const now = new Date();
  await (await collection()).updateOne(
    { userId },
    {
      $set: {
        aiProvider: input.provider,
        aiKeyEnc: encrypt(input.apiKey, secretContext(userId, 'aiKey')),
        aiModel: input.model?.trim() || null,
        updatedAt: now,
      },
      $setOnInsert: { userId },
    },
    { upsert: true }
  );
}

export async function clearAiSettings(userId: string): Promise<void> {
  await (
    await collection()
  ).updateOne(
    { userId },
    { $unset: { aiProvider: '', aiKeyEnc: '', aiModel: '' }, $set: { updatedAt: new Date() } }
  );
}

// --- Notification channels -------------------------------------------------

export async function getNotificationChannelSettings(userId: string): Promise<NotificationChannelSettings> {
  const doc = await (await collection()).findOne({ userId });
  const read = (payload: string | null | undefined, field: string) => (payload ? openSecret(payload, userId, field) : null);
  const slackWebhookUrl = read(doc?.slackWebhookEnc, 'slackWebhook');
  const telegramBotToken = read(doc?.telegramBotTokenEnc, 'telegramBotToken');
  const whatsappWebhookUrl = read(doc?.whatsappWebhookEnc, 'whatsappWebhook');
  const customWebhookUrl = read(doc?.customWebhookEnc, 'customWebhook');
  const stored: readonly [ChannelName, string | null | undefined, string | null][] = [
    ['slack', doc?.slackWebhookEnc, slackWebhookUrl],
    ['telegram', doc?.telegramBotTokenEnc, telegramBotToken],
    ['whatsapp', doc?.whatsappWebhookEnc, whatsappWebhookUrl],
    ['webhook', doc?.customWebhookEnc, customWebhookUrl],
  ];
  return {
    slackWebhookUrl,
    telegramBotToken,
    telegramChatId: doc?.telegramChatId ?? null,
    whatsappWebhookUrl,
    customWebhookUrl,
    unreadable: stored.filter(([, payload, value]) => payload && value === null).map(([name]) => name),
    updatedAt: doc?.channelsUpdatedAt ?? null,
  };
}

export async function getNotificationChannelSettingsView(
  userId: string
): Promise<NotificationChannelSettingsView> {
  const s = await getNotificationChannelSettings(userId);
  const state = (name: ChannelName, configured: boolean): ChannelState => ({
    configured,
    needsReentry: s.unreadable.includes(name),
  });
  return {
    slack: state('slack', Boolean(s.slackWebhookUrl)),
    telegram: { ...state('telegram', Boolean(s.telegramBotToken && s.telegramChatId)), chatId: s.telegramChatId },
    whatsapp: state('whatsapp', Boolean(s.whatsappWebhookUrl)),
    webhook: state('webhook', Boolean(s.customWebhookUrl)),
    updatedAt: s.updatedAt,
  };
}

export interface NotificationChannelInput {
  /** Present + non-empty → set/replace. Present + empty string → clear.
   * Absent → leave untouched. */
  slackWebhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  whatsappWebhookUrl?: string;
  customWebhookUrl?: string;
}

export async function setNotificationChannels(userId: string, input: NotificationChannelInput): Promise<void> {
  const set: Partial<UserSettingsDoc> = { channelsUpdatedAt: new Date(), updatedAt: new Date() };
  const unset: Record<string, ''> = {};

  if (input.slackWebhookUrl !== undefined) {
    if (input.slackWebhookUrl.trim()) set.slackWebhookEnc = encrypt(input.slackWebhookUrl.trim(), secretContext(userId, 'slackWebhook'));
    else unset.slackWebhookEnc = '';
  }
  if (input.telegramBotToken !== undefined) {
    if (input.telegramBotToken.trim()) set.telegramBotTokenEnc = encrypt(input.telegramBotToken.trim(), secretContext(userId, 'telegramBotToken'));
    else unset.telegramBotTokenEnc = '';
  }
  if (input.telegramChatId !== undefined) {
    set.telegramChatId = input.telegramChatId.trim() || null;
  }
  if (input.whatsappWebhookUrl !== undefined) {
    if (input.whatsappWebhookUrl.trim()) set.whatsappWebhookEnc = encrypt(input.whatsappWebhookUrl.trim(), secretContext(userId, 'whatsappWebhook'));
    else unset.whatsappWebhookEnc = '';
  }
  if (input.customWebhookUrl !== undefined) {
    if (input.customWebhookUrl.trim()) set.customWebhookEnc = encrypt(input.customWebhookUrl.trim(), secretContext(userId, 'customWebhook'));
    else unset.customWebhookEnc = '';
  }

  const update: Record<string, unknown> = { $set: set, $setOnInsert: { userId } };
  if (Object.keys(unset).length > 0) update.$unset = unset;

  await (await collection()).updateOne({ userId }, update, { upsert: true });
}

// --- Auto-guardrail alerts --------------------------------------------------

/** Whether newly added holdings should get default guardrail alerts
 * (trailing stop + cumulative drawdown watch) created automatically. On by
 * default — a missing/absent field reads as enabled, not disabled, so
 * existing users get the protection without having to opt in. */
export async function getAutoGuardrailsEnabled(userId: string): Promise<boolean> {
  const doc = await (await collection()).findOne({ userId });
  return doc?.autoGuardrailsEnabled ?? true;
}

export async function setAutoGuardrailsEnabled(userId: string, enabled: boolean): Promise<void> {
  await (
    await collection()
  ).updateOne(
    { userId },
    { $set: { autoGuardrailsEnabled: enabled, updatedAt: new Date() }, $setOnInsert: { userId } },
    { upsert: true }
  );
}

export async function clearNotificationChannel(
  userId: string,
  channel: 'slack' | 'telegram' | 'whatsapp' | 'webhook'
): Promise<void> {
  const unset: Record<string, ''> = { channel: '' };
  delete unset.channel;
  if (channel === 'slack') unset.slackWebhookEnc = '';
  if (channel === 'telegram') {
    unset.telegramBotTokenEnc = '';
    unset.telegramChatId = '';
  }
  if (channel === 'whatsapp') unset.whatsappWebhookEnc = '';
  if (channel === 'webhook') unset.customWebhookEnc = '';

  await (
    await collection()
  ).updateOne({ userId }, { $unset: unset, $set: { channelsUpdatedAt: new Date(), updatedAt: new Date() } });
}


// --- Email alerts -----------------------------------------------------------

/** The "email me when an alert triggers" setting (on by default) and the last attempt's outcome. */
export async function getEmailAlertSettings(userId: string): Promise<{ enabled: boolean; last: AlertEmailResult | null }> {
  const doc = await (await collection()).findOne({ userId });
  return { enabled: doc?.emailAlertsEnabled ?? true, last: doc?.lastAlertEmail ?? null };
}

export async function setEmailAlertsEnabled(userId: string, enabled: boolean): Promise<void> {
  await (
    await collection()
  ).updateOne(
    { userId },
    { $set: { emailAlertsEnabled: enabled, updatedAt: new Date() }, $setOnInsert: { userId } },
    { upsert: true }
  );
}

const MAX_DETAIL_CHARS = 300;

/** Stores the latest alert-email outcome. Best-effort: never throws, because recording must not lose a notification. */
export async function recordAlertEmailResult(userId: string, result: { status: AlertEmailStatus; detail?: string | null }): Promise<void> {
  try {
    await (
      await collection()
    ).updateOne(
      { userId },
      {
        $set: {
          lastAlertEmail: { at: new Date(), status: result.status, detail: result.detail?.slice(0, MAX_DETAIL_CHARS) ?? null },
          updatedAt: new Date(),
        },
        $setOnInsert: { userId },
      },
      { upsert: true }
    );
  } catch {
    /* best-effort only */
  }
}


// --- Optional emails (ADR 0115) ----------------------------------------------

/** Every optional email, off unless the user turned it on. */
export async function getMailingPrefs(userId: string): Promise<MailingPrefs> {
  const doc = await (await collection()).findOne({ userId });
  return normalisePrefs(doc?.mailingPrefs);
}

export async function setMailingPref(userId: string, category: MailingCategory, enabled: boolean): Promise<void> {
  // Optional emails default to off, so turning one off (e.g. via an unsubscribe link after account deletion)
  // must not recreate a userSettings document for a deleted id (#738).
  const update = enabled
    ? { $set: { [`mailingPrefs.${category}`]: true, updatedAt: new Date() }, $setOnInsert: { userId } }
    : { $set: { [`mailingPrefs.${category}`]: false, updatedAt: new Date() } };
  await (await collection()).updateOne({ userId }, update, { upsert: enabled });
}

/** The users who opted into one category, optionally limited to one user (a self-hosted instance only serves `local`). */
export async function listOptedIn(category: MailingCategory, onlyUserId?: string): Promise<string[]> {
  const docs = await (await collection())
    .find({ [`mailingPrefs.${category}`]: true, ...(onlyUserId ? { userId: onlyUserId } : {}) }, { projection: { userId: 1 } })
    .toArray();
  return docs.map((d) => d.userId);
}
