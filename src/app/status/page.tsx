import type { Metadata } from 'next';
import { Navbar } from '@/components/landing/Navbar';
import { Footer } from '@/components/landing/Footer';
import { getSystemStatus } from '@/lib/system/health';
import { StatusPageClient } from './StatusPageClient';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'System status',
  description: 'Live health checks, latency telemetry, and 30-day history of MarketMitra’s infrastructure.',
  alternates: { canonical: '/status' },
};

export default async function StatusPage() {
  const status = await getSystemStatus();
  return (
    <div className={styles.page}>
      <Navbar />
      <StatusPageClient initialStatus={status} />
      <Footer />
    </div>
  );
}
