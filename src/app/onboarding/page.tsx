import { redirect } from 'next/navigation';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { listUserAiKeys } from '@/lib/ai/keyVault';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { isEncKeyConfigured } from '@/lib/crypto';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isHosted } from '@/lib/deployment-mode';
import { listHoldings } from '@/lib/holdings';
import { getPreferences } from '@/lib/preferences/store';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Welcome' };

export default async function OnboardingPage() {
  const userId = await getCurrentUserId().catch(() => null);
  if (!userId) redirect('/sign-in');

  const [prefs, holdings, aiKeys, hasAiKey] = await Promise.all([
    getPreferences(userId),
    listHoldings(userId).catch(() => []),
    listUserAiKeys(userId).catch(() => []),
    // A failed check reads as no key: better to under-promise than to say a stock is watched.
    getUserAiConfig(userId).then((c) => c !== null, () => false),
  ]);
  const primary = aiKeys.find((k) => k.isEnabled) ?? aiKeys[0] ?? null;

  return (
    <OnboardingWizard
      initialRiskProfile={prefs.onboarding.riskProfile}
      initialHoldings={holdings.map(({ id, symbol, quantity, avgPrice }) => ({ id, symbol, quantity, avgPrice }))}
      initialKeys={aiKeys}
      encConfigured={isEncKeyConfigured()}
      savedProvider={primary?.provider ?? null}
      analystsActive={prefs.agents.auto}
      initialHasAiKey={hasAiKey}
      hosted={isHosted()}
    />
  );
}
