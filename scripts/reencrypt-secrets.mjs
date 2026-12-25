#!/usr/bin/env node
// Re-encrypts stored secrets with the current SETTINGS_ENC_KEY, so a retired key can be dropped (ADR 0118).
// Needs MONGODB_URI, MONGODB_DB, SETTINGS_ENC_KEY and, for the values being moved, SETTINGS_ENC_KEY_PREVIOUS in the environment.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/reencrypt-secrets.mjs            dry run: counts only, writes nothing
//   node scripts/reencrypt-secrets.mjs --apply    rewrite the values
//
// Prints counts only: never a user id, a key or a value. Exits 1 if any value could not be read.

import { MongoClient } from 'mongodb';
import { encrypt, isCurrentCiphertext, openSecret, secretContext } from '../src/lib/crypto.ts';
import { planReencryption } from '../src/lib/security/reencrypt.ts';

const COLLECTIONS = {
  userAiKeys: [{ key: 'encryptedKey', field: 'aiKey' }],
  userSettings: [
    { key: 'aiKeyEnc', field: 'aiKey' },
    { key: 'slackWebhookEnc', field: 'slackWebhook' },
    { key: 'telegramBotTokenEnc', field: 'telegramBotToken' },
    { key: 'whatsappWebhookEnc', field: 'whatsappWebhook' },
    { key: 'customWebhookEnc', field: 'customWebhook' },
  ],
};

const cipher = {
  isCurrent: isCurrentCiphertext,
  open: openSecret,
  seal: (plaintext, userId, field) => encrypt(plaintext, secretContext(userId, field)),
};

const apply = process.argv.includes('--apply');
// No default database name: counting nothing in the wrong one would look like it is safe to drop the old key.
for (const name of ['MONGODB_URI', 'MONGODB_DB', 'SETTINGS_ENC_KEY']) {
  if (!process.env[name]) throw new Error(`${name} is not set`);
}

const client = new MongoClient(process.env.MONGODB_URI);
try {
  const db = client.db(process.env.MONGODB_DB);
  for (const [name, fields] of Object.entries(COLLECTIONS)) {
    let stale = 0;
    let written = 0;
    let unreadable = 0;
    for await (const doc of db.collection(name).find({})) {
      const plan = planReencryption(doc, fields, cipher);
      unreadable += plan.unreadable.length;
      const count = Object.keys(plan.set).length;
      stale += count;
      if (!apply || count === 0) continue;
      const result = await db.collection(name).updateOne({ _id: doc._id, ...plan.match }, { $set: plan.set });
      written += result.modifiedCount * count;
    }
    if (unreadable > 0) process.exitCode = 1;
    process.stdout.write(`${name}: ${stale} to re-encrypt, ${written} rewritten, ${unreadable} unreadable\n`);
  }
} finally {
  await client.close();
}
