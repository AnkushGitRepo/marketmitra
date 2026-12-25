import { describe, expect, it } from 'vitest';
import { planReencryption, type SecretCipher } from './reencrypt';

const cipher: SecretCipher = {
  isCurrent: (payload) => payload.startsWith('new:'),
  open: (payload) => (payload.startsWith('old:') ? payload.slice(4) : null),
  seal: (plaintext, userId, field) => `new:${userId}:${field}:${plaintext}`,
};

describe('planReencryption', () => {
  const doc = { userId: 'u1', slackWebhookEnc: 'old:hook', telegramBotTokenEnc: 'new:x', customWebhookEnc: 'junk', whatsappWebhookEnc: null };
  const fields = [
    { key: 'slackWebhookEnc', field: 'slackWebhook' },
    { key: 'telegramBotTokenEnc', field: 'telegramBotToken' },
    { key: 'customWebhookEnc', field: 'customWebhook' },
    { key: 'whatsappWebhookEnc', field: 'whatsappWebhook' },
  ];

  it('rewrites only old values, matches on what it read, and counts the unreadable', () => {
    expect(planReencryption(doc, fields, cipher)).toEqual({
      set: { slackWebhookEnc: 'new:u1:slackWebhook:hook' },
      match: { slackWebhookEnc: 'old:hook' },
      unreadable: ['customWebhook'],
    });
  });

  it('does not change the document it was given', () => {
    const before = { ...doc };
    planReencryption(doc, fields, cipher);
    expect(doc).toEqual(before);
  });
});
