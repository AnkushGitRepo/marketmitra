import { readPreferences } from '@/lib/preferences/store';
import { ensureAnalystIndexes, forgetRemoval, spawnAnalyst } from './store';

/** A new holding gets an analyst unless the user turned automatic analysts off. Best effort: it must never fail adding a holding. */
export async function autoSpawnForHolding(userId: string, symbol: string): Promise<void> {
  try {
    // Newly added, so an earlier removal no longer applies, whether or not an analyst is created for it now.
    await forgetRemoval(userId, symbol);
    const prefs = await readPreferences(userId);
    if (!prefs.agents.auto) return;
    await ensureAnalystIndexes().catch(() => undefined);
    await spawnAnalyst(userId, symbol, 'holding');
  } catch {
    /* the cron backfills any holding that is missed here */
  }
}
