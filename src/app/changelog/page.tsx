import type { Metadata } from 'next';
import { Footer } from '@/components/landing/Footer';
import { Navbar } from '@/components/landing/Navbar';
import { ChangelogView } from '@/components/changelog/ChangelogView';
import { GITHUB_REPO_URL } from '@/lib/github/repoStats';
import { formatChangelogDate } from '@/lib/release/changelogView';
import { loadChangelogView } from '@/lib/release/loadChangelog';
import styles from './page.module.css';

export const metadata: Metadata = {
  title: 'Changelog',
  description:
    'Every user-visible update, API addition, bug fix, and security improvement in MarketMitra, sourced directly from CHANGELOG.md.',
  alternates: { canonical: '/changelog' },
};

export default function ChangelogPage() {
  const data = loadChangelogView();
  const latestRelease = data.releases.find((r) => !r.isUnreleased);

  return (
    <div className={styles.page}>
      <Navbar />
      <header className={styles.heroBand}>
        <div className={styles.hero}>
          <div className={styles.heroText}>
            <div className={styles.badge}>
              <span className={styles.badgeDot} aria-hidden="true" />
              Keep a Changelog 1.1.0 · SemVer 2.0.0
            </div>
            <h1 className={styles.title}>Product changelog</h1>
            <p className={styles.subtitle}>
              Every user-visible feature, API addition, bug fix, and security hardening shipped in
              MarketMitra — rendered directly from <code className={styles.codeTag}>CHANGELOG.md</code>{' '}
              in Keep a Changelog format.
            </p>
            <div className={styles.actions}>
              {latestRelease && (
                <a href={`#${latestRelease.id}`} className={styles.primaryBtn}>
                  Latest release · v{latestRelease.version}
                </a>
              )}
              <a href="/api/changelog" className={styles.secondaryBtn}>
                JSON endpoint
              </a>
              <a
                href={`${GITHUB_REPO_URL}/releases`}
                target="_blank"
                rel="noreferrer"
                className={styles.secondaryBtn}
              >
                GitHub releases
              </a>
            </div>
          </div>

          <div className={styles.summaryPanel}>
            <div className={styles.summaryEyebrow}>Release ledger</div>
            <div className={styles.summaryGrid}>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Current release</div>
                <div className={styles.summaryValue}>v{data.currentVersion}</div>
                <div className={styles.summaryHint}>
                  {formatChangelogDate(latestRelease?.date ?? null) ?? 'Latest tag'}
                </div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Queued on main</div>
                <div className={`${styles.summaryValue} ${styles.summaryMint}`}>
                  {data.unreleasedCount}
                </div>
                <div className={styles.summaryHint}>Unreleased updates</div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Published tags</div>
                <div className={styles.summaryValue}>{data.totalReleases}</div>
                <div className={styles.summaryHint}>Tagged versions</div>
              </div>
              <div className={styles.summaryCell}>
                <div className={styles.summaryLabel}>Logged items</div>
                <div className={styles.summaryValue}>{data.totalEntries}</div>
                <div className={styles.summaryHint}>Human-curated entries</div>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main>
        <ChangelogView data={data} repoUrl={GITHUB_REPO_URL} />
      </main>
      <Footer />
    </div>
  );
}
