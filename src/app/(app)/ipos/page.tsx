import { getCurrentUserId } from '@/lib/currentUserId';
import { getIpoWatch } from '@/lib/alerts/store';
import { getIposOrNull } from '@/lib/dashboard/iposApi';
import { istToday } from '@/lib/dashboard/ipoFilters';
import { getAiConfig, resolveHasAiKey } from '@/lib/ai/userAiConfig';
import { resolvePromptMode } from '@/lib/ai/promptModeStore';
import { getCachedIpoBriefs } from '@/lib/ai/ipoBriefCache';
import type { IpoWatchParams } from '@/lib/alerts/types';
import { IposPageClient } from './IposPageClient';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export default async function IposPage() {
  const userId = await getCurrentUserId();

  const [watch, loaded, aiKeyAvailable, mode] = await Promise.all([
    userId
      ? getIpoWatch(userId)
          .then((w) => (w ? (w.params as IpoWatchParams) : null))
          .catch(() => null)
      : Promise.resolve(null),
    getIposOrNull(),
    userId ? resolveHasAiKey(getAiConfig(userId, { allowEnv: true })) : Promise.resolve(false),
    userId ? resolvePromptMode(userId) : Promise.resolve('guarded' as const),
  ]);
  const ipos = loaded ?? [];

  // The last brief generated for each IPO, so a page reload shows it instead of an empty card (the server already caches them).
  const briefs = await getCachedIpoBriefs(ipos.map((i) => i.slug), mode === 'unrestricted' ? userId : null);

  return (
    <div className={styles.pageRoot}>
      <IposPageClient ipos={ipos} unavailable={loaded === null} today={istToday(new Date())} initialWatch={watch} aiKeyAvailable={aiKeyAvailable} briefs={briefs} />
    </div>
  );
}
