import { cache } from 'react';
import { getDb } from '@/lib/mongodb';
import { DEFAULT_PREFERENCES, applyPatch, resolvePreferences, type Preferences, type PreferencesPatch } from './schema';

interface PreferencesDoc {
  userId: string;
  prefs: unknown;
  updatedAt: Date;
}

async function collection() {
  const db = await getDb();
  return db.collection<PreferencesDoc>('userPreferences');
}

/**
 * The stored preferences, or an error when they cannot be read. For work nobody is watching (sweeps, scheduled mail), where the
 * defaults would switch on something the user switched off.
 */
export async function readPreferences(userId: string): Promise<Preferences> {
  const doc = await (await collection()).findOne({ userId });
  return resolvePreferences(doc?.prefs);
}

/** Never throws: a database hiccup falls back to defaults rather than breaking every page.
 * Read once per page render (layout, page and prompt mode all ask); not cached outside a render. */
export const getPreferences = cache(async (userId: string | null): Promise<Preferences> => {
  if (!userId) return DEFAULT_PREFERENCES;
  try {
    return await readPreferences(userId);
  } catch {
    return DEFAULT_PREFERENCES;
  }
});

/**
 * Writes only the fields in the patch (dotted `$set`), without reading first. Two quick patches therefore
 * cannot overwrite each other, and a failed read can no longer replace stored preferences with defaults.
 * The answer is the stored preferences after the write; if that read fails, the patch applied to defaults.
 */
export async function updatePreferences(userId: string, patch: PreferencesPatch): Promise<Preferences> {
  const $set: Record<string, unknown> = { updatedAt: new Date() };
  for (const [group, fields] of Object.entries(patch)) {
    if (!fields || typeof fields !== 'object') continue;
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) $set[`prefs.${group}.${key}`] = value;
    }
  }
  await (await collection()).updateOne({ userId }, { $set }, { upsert: true });
  try {
    const doc = await (await collection()).findOne({ userId });
    return resolvePreferences(doc?.prefs);
  } catch {
    return applyPatch(DEFAULT_PREFERENCES, patch);
  }
}
