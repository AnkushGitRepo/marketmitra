import { notFound } from 'next/navigation';
import { loadUserReport } from '@/lib/admin/userStatsLoad';
import { isAdminUser } from '@/lib/auth/admin';
import { getCurrentUserId } from '@/lib/currentUserId';
import { isHosted } from '@/lib/deployment-mode';
import pageStyles from '../page.module.css';
import { UsersClient } from './UsersClient';
import styles from './Users.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Users' };

export default async function UsersPage() {
  if (!isAdminUser(await getCurrentUserId())) notFound();

  if (!isHosted()) {
    return (
      <div className={pageStyles.pageRoot}>
        <p className={pageStyles.eyebrow}>System</p>
        <h1 className={pageStyles.h1}>Users</h1>
        <p className={styles.empty} style={{ marginTop: 18 }}>
          This page needs the hosted site, where people sign in with accounts. A self-hosted install has one user, so there is nothing to count here.
        </p>
      </div>
    );
  }

  const report = await loadUserReport().catch(() => null);
  return <UsersClient initial={report} />;
}
