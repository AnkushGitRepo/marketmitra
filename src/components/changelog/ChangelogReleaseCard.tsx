import Link from 'next/link';
import {
  formatChangelogDate,
  type ChangelogInlineToken,
  type ChangelogRelease,
} from '@/lib/release/changelogView';
import { CATEGORY_CLASS } from './changelogStyles';
import styles from './ChangelogView.module.css';

interface ChangelogReleaseCardProps {
  readonly release: ChangelogRelease;
  readonly currentVersion: string;
  readonly isFiltered: boolean;
  readonly collapsed: boolean;
  readonly onToggleCollapse: (id: string) => void;
}

export function ExternalArrowIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 17 17 7" />
      <path d="M7 7h10v10" />
    </svg>
  );
}

function ChevronIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={collapsed ? styles.chevronCollapsed : styles.chevronExpanded}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function renderInline(tokens: readonly ChangelogInlineToken[]) {
  return tokens.map((token, idx) => {
    switch (token.t) {
      case 'strong':
        return <strong key={idx}>{token.v}</strong>;
      case 'em':
        return <em key={idx}>{token.v}</em>;
      case 'code':
        return (
          <code key={idx} className={styles.inlineCode}>
            {token.v}
          </code>
        );
      case 'link': {
        return token.href.startsWith('/') ? (
          <Link key={idx} href={token.href} className={styles.inlineLink}>
            {token.v}
          </Link>
        ) : (
          <a
            key={idx}
            href={token.href}
            target="_blank"
            rel="noreferrer"
            className={styles.inlineLink}
          >
            {token.v}
          </a>
        );
      }
      case 'text':
      default:
        return <span key={idx}>{token.v}</span>;
    }
  });
}

function compareLabel(release: ChangelogRelease): string {
  if (release.isUnreleased) return 'Compare changes';
  if (release.compareUrl?.includes('/releases/tag/')) return 'Release tag';
  return 'Compare diff';
}

/** Single release card (or Unreleased queue) with category breakdown, entries, and #N links. */
export function ChangelogReleaseCard({
  release,
  currentVersion,
  isFiltered,
  collapsed,
  onToggleCollapse,
}: ChangelogReleaseCardProps) {
  const formattedDate = formatChangelogDate(release.date);

  return (
    <article
      id={release.id}
      className={styles.releaseArticle}
      aria-labelledby={`${release.id}-heading`}
    >
      <div className={styles.spineMarker} aria-hidden="true">
        <span className={`${styles.spineDot} ${release.isUnreleased ? styles.spineDotLive : ''}`} />
      </div>

      <div className={styles.releaseCard}>
        <header className={styles.releaseHeader}>
          <div className={styles.releaseTitleRow}>
            <div className={styles.releaseIdentity}>
              {release.isUnreleased ? (
                <span className={styles.unreleasedPill}>
                  <span className={styles.unreleasedDot} aria-hidden="true" />
                  Unreleased
                </span>
              ) : (
                <span className={styles.versionPill}>v{release.version}</span>
              )}

              <h2 id={`${release.id}-heading`} className={styles.releaseTitle}>
                {release.isUnreleased
                  ? `Ahead of v${currentVersion} on main`
                  : `Release ${release.version}`}
              </h2>

              {release.yanked && <span className={styles.yankedBadge}>Yanked</span>}
            </div>

            <div className={styles.releaseActions}>
              {release.compareUrl && (
                <a
                  href={release.compareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.compareLink}
                >
                  {compareLabel(release)}
                  <ExternalArrowIcon />
                </a>
              )}
              {!isFiltered && (
                <button
                  type="button"
                  className={styles.collapseBtn}
                  onClick={() => onToggleCollapse(release.id)}
                  aria-expanded={!collapsed}
                  aria-controls={`${release.id}-body`}
                >
                  <span>{collapsed ? 'Expand' : 'Collapse'}</span>
                  <ChevronIcon collapsed={collapsed} />
                </button>
              )}
            </div>
          </div>

          <div className={styles.releaseMetaRow}>
            {formattedDate && release.date ? (
              <time dateTime={release.date} className={styles.releaseDate}>
                {formattedDate}
              </time>
            ) : (
              <span className={styles.releaseDate}>Next release candidate</span>
            )}
            <span className={styles.metaDivider} aria-hidden="true">
              ·
            </span>
            <span className={styles.releaseCount}>
              {release.entryCount} {release.entryCount === 1 ? 'change' : 'changes'}
            </span>
            <div className={styles.sectionBreakdown}>
              {release.sections.map((sec) => (
                <span key={sec.category} className={styles.breakdownChip}>
                  <span
                    className={`${styles.catDot} ${styles[CATEGORY_CLASS[sec.category]]}`}
                    aria-hidden="true"
                  />
                  {sec.items.length} {sec.category}
                </span>
              ))}
            </div>
          </div>
        </header>

        {!collapsed && (
          <div id={`${release.id}-body`} className={styles.releaseBody}>
            {release.sections.map((section) => (
              <section key={section.category} className={styles.categoryGroup}>
                <div className={styles.categoryHeader}>
                  <span
                    className={`${styles.categoryBadge} ${styles[CATEGORY_CLASS[section.category]]}`}
                  >
                    {section.category}
                  </span>
                  <span className={styles.categoryCount}>{section.items.length}</span>
                </div>
                <ul className={styles.entryList}>
                  {section.items.map((item) => (
                    <li key={item.id} className={styles.entryItem}>
                      <div className={styles.entryContent}>
                        {item.breaking && <span className={styles.breakingBadge}>Breaking</span>}
                        <span className={styles.entryText}>{renderInline(item.tokens)}</span>
                        {item.references.length > 0 && (
                          <span className={styles.refList}>
                            {item.references.map((ref) => (
                              <a
                                key={ref.label}
                                href={ref.href}
                                target="_blank"
                                rel="noreferrer"
                                className={styles.refChip}
                              >
                                {ref.label}
                              </a>
                            ))}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
