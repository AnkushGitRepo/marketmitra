import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const findOne = vi.fn();
const updateOne = vi.fn();
vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne, updateOne }) }) }));

import { encrypt, secretContext } from '@/lib/crypto';
import { getNotificationChannelSettings, getNotificationChannelSettingsView, setMailingPref } from './userSettings';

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

describe('setMailingPref (#738)', () => {
  beforeEach(() => {
    updateOne.mockReset();
    updateOne.mockResolvedValue({ matchedCount: 1 });
  });

  it('does not upsert when turning an optional email off', async () => {
    await setMailingPref('deleted-user', 'digest', false);
    expect(updateOne).toHaveBeenCalledWith(
      { userId: 'deleted-user' },
      { $set: { 'mailingPrefs.digest': false, updatedAt: expect.any(Date) } },
      { upsert: false },
    );
  });

  it('upserts when turning an optional email on', async () => {
    await setMailingPref('active-user', 'digest', true);
    expect(updateOne).toHaveBeenCalledWith(
      { userId: 'active-user' },
      { $set: { 'mailingPrefs.digest': true, updatedAt: expect.any(Date) }, $setOnInsert: { userId: 'active-user' } },
      { upsert: true },
    );
  });
});
