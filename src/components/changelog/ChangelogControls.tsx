import {
  formatChangelogDate,
  type ChangelogRelease,
} from '@/lib/release/changelogView';
import type { ChangelogType } from '@/lib/release/release';
import { CATEGORY_CLASS } from './changelogStyles';
import styles from './ChangelogView.module.css';

interface ChangelogControlsProps {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly selectedCategory: ChangelogType | 'all';
  readonly onSelectCategory: (category: ChangelogType | 'all') => void;
  readonly availableCategories: readonly ChangelogType[];
  readonly categoryTotals: Readonly<Partial<Record<ChangelogType, number>>>;
  readonly totalEntries: number;
  readonly releases: readonly ChangelogRelease[];
  readonly filteredReleases: readonly ChangelogRelease[];
  readonly isFiltered: boolean;
}

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

/** Sticky filter rail with live search, Keep a Changelog category pills, and release jump links. */
export function ChangelogControls({
  query,
  onQueryChange,
  selectedCategory,
  onSelectCategory,
  availableCategories,
  categoryTotals,
  totalEntries,
  releases,
  filteredReleases,
  isFiltered,
}: ChangelogControlsProps) {
  return (
    <aside className={styles.sidebar} aria-label="Changelog filters and releases">
      <div className={styles.controlCard}>
        <div>
          <label htmlFor="changelog-search" className={styles.railLabel}>
            Search updates
          </label>
          <div className={styles.searchWrap}>
            <span className={styles.searchIcon}>
              <SearchIcon />
            </span>
            <input
              id="changelog-search"
              type="search"
              className={styles.searchInput}
              placeholder="Filter updates or #PR…"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              aria-label="Filter changelog entries"
            />
            {query && (
              <button
                type="button"
                className={styles.clearBtn}
                onClick={() => onQueryChange('')}
                aria-label="Clear search query"
              >
                ×
              </button>
            )}
          </div>
        </div>

        <div className={styles.railSection}>
          <div className={styles.railLabel}>Change type</div>
          <div className={styles.filterPills} role="group" aria-label="Filter by change type">
            <button
              type="button"
              className={`${styles.filterPill} ${selectedCategory === 'all' ? styles.filterPillActive : ''}`}
              onClick={() => onSelectCategory('all')}
              aria-pressed={selectedCategory === 'all'}
            >
              <span>All</span>
              <span className={styles.filterCount}>{totalEntries}</span>
            </button>
            {availableCategories.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  className={`${styles.filterPill} ${active ? styles.filterPillActive : ''}`}
                  onClick={() => onSelectCategory(active ? 'all' : category)}
                  aria-pressed={active}
                >
                  <span className={styles.filterPillLeft}>
                    <span
                      className={`${styles.catDot} ${styles[CATEGORY_CLASS[category]]}`}
                      aria-hidden="true"
                    />
                    <span>{category}</span>
                  </span>
                  <span className={styles.filterCount}>{categoryTotals[category]}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.railSection}>
          <div className={styles.railLabel}>Jump to release</div>
          <nav className={styles.versionIndex} aria-label="Releases">
            {releases.map((rel) => {
              const matchingRel = filteredReleases.find((r) => r.id === rel.id);
              const visibleCount = matchingRel?.entryCount ?? 0;
              const dimmed = isFiltered && visibleCount === 0;
              const metaText = rel.date
                ? formatChangelogDate(rel.date)
                : isFiltered
                  ? `${visibleCount} matching`
                  : `${rel.entryCount} queued`;

              const content = (
                <>
                  <span className={styles.versionNavName}>
                    {rel.isUnreleased ? (
                      <>
                        <span className={styles.unreleasedDot} aria-hidden="true" />
                        Unreleased
                      </>
                    ) : (
                      `v${rel.version}`
                    )}
                  </span>
                  <span className={styles.versionNavMeta}>{metaText}</span>
                </>
              );

              return dimmed ? (
                <span
                  key={rel.id}
                  className={`${styles.versionNavLink} ${styles.versionNavDimmed}`}
                  aria-disabled="true"
                >
                  {content}
                </span>
              ) : (
                <a key={rel.id} href={`#${rel.id}`} className={styles.versionNavLink}>
                  {content}
                </a>
              );
            })}
          </nav>
        </div>
      </div>
    </aside>
  );
}
