import { notFound } from 'next/navigation';
import { isAdminUser } from '@/lib/auth/admin';
import { getCurrentUserId } from '@/lib/currentUserId';
import { buildCostReport } from '@/lib/costs/report';
import { CostsClient } from './CostsClient';
import pageStyles from '../page.module.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Costs' };

export default async function CostsPage() {
  if (!isAdminUser(await getCurrentUserId())) notFound();
  const report = await buildCostReport().catch(() => null);

  return (
    <div className={pageStyles.pageRoot}>
      <p className={pageStyles.eyebrow}>System</p>
      <h1 className={pageStyles.h1}>Costs and limits</h1>
      <p className={pageStyles.introNote}>What the app spends on your behalf, and the switches that stop it. Days are UTC.</p>
      {report ? <CostsClient initial={report} /> : <p className={pageStyles.introNote}>The cost figures could not be loaded. Reload to try again.</p>}
    </div>
  );
}
