// One record per (user, name): saving under a name that exists replaces that scenario.

import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/mongodb';
import type { WhatIfLeg } from './rebalance';
import { MAX_SCENARIOS, type Scenario, type ScenarioInput } from './scenarios';

interface ScenarioDoc {
  _id: ObjectId;
  userId: string;
  name: string;
  legs: WhatIfLeg[];
  createdAt: Date;
  updatedAt: Date;
}

const toScenario = (doc: ScenarioDoc): Scenario => ({ id: doc._id.toString(), name: doc.name, legs: doc.legs });

let indexPromise: Promise<unknown> | undefined;

async function collection() {
  const col = (await getDb()).collection<ScenarioDoc>('whatIfScenarios');
  indexPromise ??= col.createIndexes([{ key: { userId: 1, createdAt: 1 }, name: 'user_created' }]).catch(() => {
    indexPromise = undefined;
  });
  await indexPromise;
  return col;
}

export async function listScenarios(userId: string): Promise<Scenario[]> {
  const col = await collection();
  return (await col.find({ userId }).sort({ createdAt: 1 }).toArray()).map(toScenario);
}

/** Returns null when a new name would pass the per-user cap. */
export async function saveScenario(userId: string, input: ScenarioInput): Promise<Scenario | null> {
  const col = await collection();
  const existing = await col.findOne({ userId, name: input.name });
  if (!existing && (await col.countDocuments({ userId })) >= MAX_SCENARIOS) return null;
  const now = new Date();
  const doc = await col.findOneAndUpdate(
    { userId, name: input.name },
    { $set: { legs: input.legs, updatedAt: now }, $setOnInsert: { _id: new ObjectId(), createdAt: now } },
    { upsert: true, returnDocument: 'after' }
  );
  return doc ? toScenario(doc) : null;
}

export async function deleteScenario(userId: string, id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const col = await collection();
  return (await col.deleteOne({ _id: new ObjectId(id), userId })).deletedCount > 0;
}
