import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const findOne = vi.fn();
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne }) }) }));

import { encrypt, secretContext } from '@/lib/crypto';
import { getNotificationChannelSettings, getNotificationChannelSettingsView } from './userSettings';

const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');

describe('notification channels that cannot be decrypted', () => {
  beforeEach(() => {
    vi.stubEnv('SETTINGS_ENC_KEY', KEY);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('keeps the readable channels and marks the rest for re-entry', async () => {
    findOne.mockResolvedValue({
      userId: 'u1',
      slackWebhookEnc: encrypt('https://hooks.slack.com/services/x', secretContext('u1', 'slackWebhook')),
      customWebhookEnc: 'aaaa.bbbb.cccc',
    });
    await expect(getNotificationChannelSettings('u1')).resolves.toMatchObject({
      slackWebhookUrl: 'https://hooks.slack.com/services/x',
      customWebhookUrl: null,
    });
    await expect(getNotificationChannelSettingsView('u1')).resolves.toMatchObject({
      slack: { configured: true, needsReentry: false },
      webhook: { configured: false, needsReentry: true },
      telegram: { configured: false, needsReentry: false },
    });
  });
});
