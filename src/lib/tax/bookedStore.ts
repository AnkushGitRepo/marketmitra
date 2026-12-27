// One record per user per financial year, so last year's gains never carry into the next.

import { getDb } from '@/lib/mongodb';
import type { BookedGains } from './booked';

interface BookedDoc {
  userId: string;
  /** e.g. "FY 2026-27". */
  financialYear: string;
  short: number;
  long: number;
  updatedAt: Date;
}

let indexPromise: Promise<unknown> | undefined;

async function collection() {
  const col = (await getDb()).collection<BookedDoc>('bookedGains');
  indexPromise ??= col.createIndexes([{ key: { userId: 1, financialYear: 1 }, name: 'user_fy' }]).catch(() => {
    indexPromise = undefined;
  });
  await indexPromise;
  return col;
}

export async function getBooked(userId: string, financialYear: string): Promise<BookedGains | null> {
  const doc = await (await collection()).findOne({ userId, financialYear });
  return doc ? { short: doc.short, long: doc.long } : null;
}

export async function saveBooked(userId: string, financialYear: string, gains: BookedGains): Promise<void> {
  await (await collection()).updateOne(
    { userId, financialYear },
    { $set: { short: gains.short, long: gains.long, updatedAt: new Date() } },
    { upsert: true }
  );
}

/** Every year's record, for the data export. */
export async function listBooked(userId: string): Promise<(BookedGains & { financialYear: string })[]> {
  const docs = await (await collection()).find({ userId }).toArray();
  return docs.map((d) => ({ financialYear: d.financialYear, short: d.short, long: d.long }));
}
