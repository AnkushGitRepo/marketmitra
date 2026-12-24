import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { AccountGate } from '@/components/account/AccountGate';
import { AppShell } from '@/components/appshell/AppShell';
import { daysUntilDeletion } from '@/lib/account/lifecycle';
import { getLifecycle } from '@/lib/account/lifecycleStore';
import { isAdvisorEnabled } from '@/lib/advisor/flag';
import { HostedClerkProvider } from '@/components/auth/HostedClerkProvider';
import { isHosted } from '@/lib/deployment-mode';
import { getCurrentUserId } from '@/lib/currentUserId';
import { resolveOnboardingGate } from '@/lib/onboarding/gate';
import { getPreferences, updatePreferences } from '@/lib/preferences/store';
import { maybeSendWelcome } from '@/lib/welcome';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Never throws: falls back to defaults so a database hiccup cannot take every page down.
  const userId = await getCurrentUserId().catch(() => null);
  // A deactivated or pending-deletion account (#535) sees a page to reactivate or delete instead of the app. A failed
  // lookup shows the app: background work and tokens are paused separately, so this only affects the screen.
  // Preferences do not depend on the lifecycle, so both are read at once; the preferences are simply unused for a gated account.
  const [lifecycle, prefs] = await Promise.all([
    isHosted() && userId ? getLifecycle(userId).catch(() => null) : Promise.resolve(null),
    getPreferences(userId),
  ]);
  if (lifecycle) {
    return (
      <HostedClerkProvider>
        <AccountGate status={lifecycle.status} locked={lifecycle.forced === true} deleteAfter={lifecycle.deleteAfter?.toISOString() ?? null} daysLeft={daysUntilDeletion(lifecycle, new Date())} />
      </HostedClerkProvider>
    );
  }
  // First run (ADR 0075): a user with no holdings and no flag goes to the wizard; one who already has holdings is
  // stamped completed so this check stops touching the database for them.
  const gate = await resolveOnboardingGate(userId, prefs.onboarding);
  if (gate === 'redirect') redirect('/onboarding');
  if (gate === 'existing' && userId) after(() => updatePreferences(userId, { onboarding: { completed: true } }).then(() => undefined, () => undefined));
  // New hosted users get a one-time welcome email, sent after the response so it can never slow or break a page.
  after(() => maybeSendWelcome(userId));
  return (
    <HostedClerkProvider>
      <AppShell
        advisorEnabled={isAdvisorEnabled(userId)}
        shortcutsEnabled={prefs.shortcuts.enabled}
        shortcutBindings={prefs.shortcuts.bindings}
        hideValuesByDefault={prefs.display.hideValuesByDefault}
      >
        {children}
      </AppShell>
    </HostedClerkProvider>
  );
}
