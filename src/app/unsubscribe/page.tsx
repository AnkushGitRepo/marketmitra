import type { Metadata } from 'next';
import Link from 'next/link';
import { MAILING_INFO } from '@/lib/mailings/categories';
import { unsubscribeVerifySecrets, verifyUnsubscribeToken } from '@/lib/mailings/token';
import { applyUnsubscribe } from '@/lib/mailings/unsubscribe';
import { setMailingPref } from '@/lib/userSettings';
import styles from './page.module.css';

export const metadata: Metadata = { title: 'Unsubscribe', robots: { index: false } };
export const dynamic = 'force-dynamic';

// Public page behind the link in every optional email. The button is a form POST, so a mail scanner that only fetches the page
// cannot unsubscribe anyone by accident (ADR 0115).

interface Props {
  searchParams: Promise<{ t?: string; done?: string }>;
}

async function unsubscribe(formData: FormData) {
  'use server';
  const { redirect } = await import('next/navigation');
  const token = String(formData.get('t') ?? '');
  const result = await applyUnsubscribe(token, unsubscribeVerifySecrets(), setMailingPref);
  redirect(result.ok ? `/unsubscribe?done=${result.category}` : `/unsubscribe?t=${encodeURIComponent(token)}&done=failed`);
}

export default async function UnsubscribePage({ searchParams }: Props) {
  const { t = '', done } = await searchParams;
  const claims = verifyUnsubscribeToken(t, unsubscribeVerifySecrets());
  const doneInfo = done && done in MAILING_INFO ? MAILING_INFO[done as keyof typeof MAILING_INFO] : null;

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        {doneInfo ? (
          <>
            <h1 className={styles.title}>You are unsubscribed</h1>
            <p className={styles.text}>You will not get “{doneInfo.label}” any more. Your alerts and other settings are unchanged.</p>
          </>
        ) : claims ? (
          <>
            <h1 className={styles.title}>Unsubscribe from “{MAILING_INFO[claims.category].label}”?</h1>
            <p className={styles.text}>{MAILING_INFO[claims.category].description}</p>
            {done === 'failed' && <p className={styles.error} role="alert">That did not work. Please try again.</p>}
            <form action={unsubscribe}>
              <input type="hidden" name="t" value={t} />
              <button type="submit" className={styles.button}>Unsubscribe</button>
            </form>
          </>
        ) : (
          <>
            <h1 className={styles.title}>This link is not valid</h1>
            <p className={styles.text}>It may have been cut off. Open the email and use its Unsubscribe link again, or change your emails in Settings.</p>
          </>
        )}
        <p className={styles.foot}>
          <Link href="/alerts">Email settings</Link>
        </p>
      </div>
    </main>
  );
}
