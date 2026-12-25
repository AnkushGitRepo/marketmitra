import Link from 'next/link';
import { advisorPageUser } from '@/lib/advisor/pageGuard';
import { getPolicy } from '@/lib/advisor/policy/store';
import { DEFAULT_POLICY, type InvestmentPolicy } from '@/lib/advisor/policy/schema';
import { PolicyUnreadableError } from '@/lib/advisor/policy/readError';
import { PolicyForm } from '@/components/advisor/PolicyForm';
import styles from '@/components/advisor/advisor.module.css';

export const dynamic = 'force-dynamic';

export default async function AdvisorPolicyPage({ searchParams }: { searchParams: Promise<{ replace?: string }> }) {
  const userId = await advisorPageUser();
  if (!userId) return null;

  let saved: InvestmentPolicy | null;
  try {
    saved = await getPolicy(userId);
  } catch (error) {
    const invalid = error instanceof PolicyUnreadableError;
    // No form on a failed read: it would start from the preset, and one Save would overwrite the real policy.
    if (!invalid || (await searchParams).replace !== '1') {
      return (
        <div className={styles.card}>
          <h1 className={styles.h1}>Investment Policy</h1>
          <p className={styles.error} role="alert">
            {invalid ? error.message : 'Could not read your saved policy. Nothing was changed; reload the page to try again.'}
          </p>
          {invalid && <Link href="/advisor/policy?replace=1">Write a new policy to replace it</Link>}
        </div>
      );
    }
    return (
      <>
        <p className={styles.error} role="alert">Saving this form replaces your stored policy.</p>
        <PolicyForm initial={DEFAULT_POLICY} hasSaved={false} replaceUnreadable />
      </>
    );
  }
  return <PolicyForm initial={saved ?? DEFAULT_POLICY} hasSaved={!!saved} />;
}
