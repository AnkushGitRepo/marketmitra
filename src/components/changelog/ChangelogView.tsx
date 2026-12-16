'use client';

import { useMemo, useState } from 'react';
import {
  filterChangelogView,
  type ChangelogViewData,
} from '@/lib/release/changelogView';
import { CHANGELOG_TYPES, type ChangelogType } from '@/lib/release/release';
import { ChangelogControls } from './ChangelogControls';
import { ChangelogReleaseCard, ExternalArrowIcon } from './ChangelogReleaseCard';
import styles from './ChangelogView.module.css';

interface ChangelogViewProps {
  readonly data: ChangelogViewData;
  readonly repoUrl: string;
}

/** Interactive Keep a Changelog explorer with search, category filters, and collapsible releases. */
export function ChangelogView({ data, repoUrl }: ChangelogViewProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ChangelogType | 'all'>('all');
  const [collapsedIds, setCollapsedIds] = useState<Readonly<Record<string, boolean>>>({});

  const categoryTotals = useMemo(() => {
    const counts: Partial<Record<ChangelogType, number>> = {};
    for (const rel of data.releases) {
      for (const sec of rel.sections) {
        counts[sec.category] = (counts[sec.category] ?? 0) + sec.items.length;
      }
    }
    return counts;
  }, [data]);

  const availableCategories = useMemo(
    () => CHANGELOG_TYPES.filter((c) => (categoryTotals[c] ?? 0) > 0),
    [categoryTotals]
  );

  const filtered = useMemo(() => {
    if (selectedCategory === 'all' && query.trim() === '') return data;
    return filterChangelogView(data, {
      category: selectedCategory === 'all' ? undefined : selectedCategory,
      query,
    });
  }, [data, selectedCategory, query]);

  const isFiltered = selectedCategory !== 'all' || query.trim() !== '';

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetFilters = () => {
    setQuery('');
    setSelectedCategory('all');
  };

  return (
    <div className={styles.shell}>
      <div className={styles.layout}>
        <ChangelogControls
          query={query}
          onQueryChange={setQuery}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          availableCategories={availableCategories}
          categoryTotals={categoryTotals}
          totalEntries={data.totalEntries}
          releases={data.releases}
          filteredReleases={filtered.releases}
          isFiltered={isFiltered}
        />

        <div className={styles.timeline}>
          {isFiltered && (
            <div className={styles.activeSummary}>
              <span>
                Showing <strong>{filtered.totalEntries}</strong>{' '}
                {filtered.totalEntries === 1 ? 'change' : 'changes'} across{' '}
                <strong>{filtered.releases.length}</strong>{' '}
                {filtered.releases.length === 1 ? 'release' : 'releases'}
              </span>
              <button type="button" className={styles.resetLink} onClick={resetFilters}>
                Clear filters
              </button>
            </div>
          )}

          {filtered.releases.length === 0 ? (
            <div className={styles.emptyState}>
              <h2 className={styles.emptyTitle}>No matching changelog entries</h2>
              <p className={styles.emptyBody}>
                Nothing in <code className={styles.inlineCode}>CHANGELOG.md</code> matched your
                current filter. Try a broader term or switch back to all change types.
              </p>
              <button type="button" className={styles.resetButton} onClick={resetFilters}>
                Show all {data.totalEntries} entries
              </button>
            </div>
          ) : (
            filtered.releases.map((release) => (
              <ChangelogReleaseCard
                key={release.id}
                release={release}
                currentVersion={data.currentVersion}
                isFiltered={isFiltered}
                collapsed={!isFiltered && Boolean(collapsedIds[release.id])}
                onToggleCollapse={toggleCollapse}
              />
            ))
          )}

          <div className={styles.specNote}>
            <div>
              <div className={styles.specEyebrow}>Format &amp; automation</div>
              <p className={styles.specText}>
                Structured under{' '}
                <a
                  href="https://keepachangelog.com/en/1.1.0/"
                  target="_blank"
                  rel="noreferrer"
                  className={styles.specLink}
                >
                  Keep a Changelog 1.1.0
                </a>{' '}
                and{' '}
                <a
                  href="https://semver.org/spec/v2.0.0.html"
                  target="_blank"
                  rel="noreferrer"
                  className={styles.specLink}
                >
                  Semantic Versioning 2.0.0
                </a>
                . Every release note is validated in CI and also available as JSON at{' '}
                <a href="/api/changelog" className={styles.specLink}>
                  /api/changelog
                </a>
                .
              </p>
            </div>
            <a
              href={`${repoUrl}/blob/main/CHANGELOG.md`}
              target="_blank"
              rel="noreferrer"
              className={styles.specAction}
            >
              View raw CHANGELOG.md
              <ExternalArrowIcon />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
