import type { Preferences, PreferencesPatch } from './schema';

/** A patch that restores, in `snapshot`, exactly the fields `patch` touches (and nothing else). */
export function rollbackPatch(snapshot: Preferences, patch: PreferencesPatch): PreferencesPatch {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [group, fields] of Object.entries(patch)) {
    if (!fields || typeof fields !== 'object') continue;
    const current = (snapshot as unknown as Record<string, Record<string, unknown>>)[group] ?? {};
    const restored: Record<string, unknown> = {};
    for (const key of Object.keys(fields)) restored[key] = current[key];
    out[group] = restored;
  }
  return out as PreferencesPatch;
}
