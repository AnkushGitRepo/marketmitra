import { redirect } from 'next/navigation';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { listUserAiKeys } from '@/lib/ai/keyVault';
import { lookupAiKey } from '@/lib/ai/keyLookup';
import { isEncKeyConfigured } from '@/lib/crypto';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isHosted } from '@/lib/deployment-mode';
import { alertChecks } from '@/lib/analysts/keyNote';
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
    lookupAiKey(userId),
  ]);

  return (
    <OnboardingWizard
      initialRiskProfile={prefs.onboarding.riskProfile}
      initialHoldings={holdings.map(({ id, symbol, quantity, avgPrice }) => ({ id, symbol, quantity, avgPrice }))}
      initialKeys={aiKeys}
      encConfigured={isEncKeyConfigured()}
      analystsActive={prefs.agents.auto}
      hasAiKey={hasAiKey}
      hosted={isHosted()}
      alerts={alertChecks(isHosted(), process.env.LOCAL_AI_SCHEDULE)}
    />
  );
}
