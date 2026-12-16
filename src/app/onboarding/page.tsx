import { redirect } from 'next/navigation';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { listUserAiKeys } from '@/lib/ai/keyVault';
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

  const [prefs, holdings, aiKeys] = await Promise.all([
    getPreferences(userId),
    listHoldings(userId).catch(() => []),
    listUserAiKeys(userId).catch(() => []),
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
      hosted={isHosted()}
    />
  );
}
