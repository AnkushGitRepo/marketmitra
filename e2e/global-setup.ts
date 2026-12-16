import type { FullConfig } from '@playwright/test';
import { MongoClient } from 'mongodb';
import { E2E_DB, E2E_MONGODB_URI } from './database';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const client = await MongoClient.connect(E2E_MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  try {
    await client.db(E2E_DB).dropDatabase();
  } finally {
    await client.close();
  }

  // A fresh database opens the first-run wizard over every page, so dismiss it as "Skip setup" does.
  const baseURL = config.projects[0]?.use.baseURL;
  const res = await fetch(`${baseURL}/api/onboarding`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'dismissed' }),
  });
  if (!res.ok) throw new Error(`Could not skip the first-run setup (${res.status})`);
}
