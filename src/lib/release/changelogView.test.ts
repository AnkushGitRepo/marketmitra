import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildChangelogView,
  extractReferenceLinks,
  filterChangelogView,
  formatChangelogDate,
  parseChangelogInline,
  parseChangelogSections,
  safeChangelogHref,
} from './changelogView';

const SAMPLE = `# Changelog

All notable changes to MarketMitra are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Public \`GET /api/commodities\` endpoint with estimated prices. (#448)
- Decision journal tracking across holdings. ([#412](https://github.com/AnkushGitRepo/marketmitra/issues/412), [#419](https://github.com/AnkushGitRepo/marketmitra/issues/419))

### Security

- Pinned \`unzipper\` to \`0.12.5\` to close CVE-2026-59972. ([#484](https://github.com/AnkushGitRepo/marketmitra/issues/484))

## [0.3.0] - 2026-11-11

### Changed

- **Breaking:** App pages moved from \`/dashboard/[page]\` to \`/[page]\`. ([#40](https://github.com/AnkushGitRepo/marketmitra/pull/40))

## [0.2.0] - 2026-11-01 [YANKED]

### Fixed

- Stop chart collapsing on iPhone. (#65)

[Unreleased]: https://github.com/AnkushGitRepo/marketmitra/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/AnkushGitRepo/marketmitra/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/AnkushGitRepo/marketmitra/releases/tag/v0.2.0
`;

describe('extractReferenceLinks', () => {
  it('extracts safe http(s) reference URLs and rejects unsafe schemes', () => {
    const withUnsafe = `${SAMPLE}\n[evil]: javascript:alert(1)\n`;
    const links = extractReferenceLinks(withUnsafe);
    expect(links.Unreleased).toBe('https://github.com/AnkushGitRepo/marketmitra/compare/v0.3.0...HEAD');
    expect(links['0.3.0']).toBe('https://github.com/AnkushGitRepo/marketmitra/compare/v0.2.0...v0.3.0');
    expect(links['0.2.0']).toBe('https://github.com/AnkushGitRepo/marketmitra/releases/tag/v0.2.0');
    expect(links.evil).toBeUndefined();
  });
});

describe('parseChangelogInline', () => {
  it('parses bold, italic, code, internal paths, and safe markdown links', () => {
    const tokens = parseChangelogInline(
      'See **MarketMitra** (`GET /api/changelog`), [Changelog](/changelog), *fast* [docs](https://example.com/docs), and [bad](javascript:alert(1)).'
    );
    expect(tokens).toEqual([
      { t: 'text', v: 'See ' },
      { t: 'strong', v: 'MarketMitra' },
      { t: 'text', v: ' (' },
      { t: 'code', v: 'GET /api/changelog' },
      { t: 'text', v: '), ' },
      { t: 'link', v: 'Changelog', href: '/changelog' },
      { t: 'text', v: ', ' },
      { t: 'em', v: 'fast' },
      { t: 'text', v: ' ' },
      { t: 'link', v: 'docs', href: 'https://example.com/docs' },
      { t: 'text', v: ', and bad.' },
    ]);
  });

  it('rejects protocol-relative and backslash paths in safeChangelogHref', () => {
    expect(safeChangelogHref('/changelog')).toBe('/changelog');
    expect(safeChangelogHref('//evil.com/x')).toBe('#');
    expect(safeChangelogHref('/\\evil.com/x')).toBe('#');
    expect(safeChangelogHref('javascript:alert(1)')).toBe('#');
    expect(formatChangelogDate('2026-11-17')).toBe('17 Nov 2026');
    expect(formatChangelogDate(null)).toBeNull();
  });
});

describe('parseChangelogSections', () => {
  it('parses Keep a Changelog categories, breaking flags, and trailing issue/PR references', () => {
    const sections = parseChangelogSections(
      `### Added\n\n- Public \`GET /api/commodities\` endpoint. (#448)\n- Multi-ref item. ([#132](https://github.com/AnkushGitRepo/marketmitra/pull/132), #467)\n\n### Changed\n\n- **Breaking:** Routes moved. (#40)`
    );
    expect(sections).toHaveLength(2);
    expect(sections[0].category).toBe('Added');
    expect(sections[0].items[0]).toMatchObject({
      breaking: false,
      plainText: 'Public GET /api/commodities endpoint.',
      references: [
        { label: '#448', href: 'https://github.com/AnkushGitRepo/marketmitra/issues/448' },
      ],
    });
    expect(sections[0].items[1].references).toEqual([
      { label: '#132', href: 'https://github.com/AnkushGitRepo/marketmitra/pull/132' },
      { label: '#467', href: 'https://github.com/AnkushGitRepo/marketmitra/issues/467' },
    ]);
    expect(sections[1].category).toBe('Changed');
    expect(sections[1].items[0].breaking).toBe(true);
    expect(sections[1].items[0].plainText).toBe('Routes moved.');
  });

  it('merges continuation lines inside a single bullet entry', () => {
    const sections = parseChangelogSections(
      `### Added\n\n- First line of bullet\n  continued on second line. (#10)`
    );
    expect(sections[0].items[0].plainText).toBe('First line of bullet continued on second line.');
  });
});

describe('buildChangelogView', () => {
  it('builds structured releases with unreleased first, dates, yanked flags, and compare URLs', () => {
    const view = buildChangelogView(SAMPLE, '0.3.0');
    expect(view.currentVersion).toBe('0.3.0');
    expect(view.totalReleases).toBe(2);
    expect(view.unreleasedCount).toBe(3);
    expect(view.totalEntries).toBe(5);
    expect(view.releases.map((r) => r.id)).toEqual(['unreleased', 'v0.3.0', 'v0.2.0']);

    expect(view.releases[0]).toMatchObject({
      version: 'Unreleased',
      isUnreleased: true,
      date: null,
      yanked: false,
      entryCount: 3,
      compareUrl: 'https://github.com/AnkushGitRepo/marketmitra/compare/v0.3.0...HEAD',
    });
    expect(view.releases[1]).toMatchObject({
      version: '0.3.0',
      isUnreleased: false,
      date: '2026-11-11',
      yanked: false,
      entryCount: 1,
      compareUrl: 'https://github.com/AnkushGitRepo/marketmitra/compare/v0.2.0...v0.3.0',
    });
    expect(view.releases[2]).toMatchObject({
      version: '0.2.0',
      date: '2026-11-01',
      yanked: true,
      compareUrl: 'https://github.com/AnkushGitRepo/marketmitra/releases/tag/v0.2.0',
    });
  });

  it('parses the real repository CHANGELOG.md cleanly without losing any version', () => {
    const real = readFileSync(join(process.cwd(), 'CHANGELOG.md'), 'utf8');
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      version: string;
    };
    const view = buildChangelogView(real, pkg.version);
    expect(view.currentVersion).toBe(pkg.version);
    expect(view.totalReleases).toBeGreaterThanOrEqual(5);
    // [Unreleased] is listed first only while it has entries; right after a release it is empty and omitted.
    const released = view.releases.filter((r) => !r.isUnreleased);
    expect(released[0].version).toBe(pkg.version);
    expect(view.releases.slice(0, 2).some((r) => r.version === pkg.version)).toBe(true);
    expect(view.totalEntries).toBeGreaterThan(50);
    for (const rel of view.releases) {
      for (const sec of rel.sections) {
        for (const item of sec.items) {
          expect(item.plainText, `unstripped trailing ref in: ${item.plainText}`).not.toMatch(
            /\((?:#\d+|\[#\d+\])/
          );
        }
      }
    }
  });
});

describe('filterChangelogView', () => {
  it('filters by version, category, and free-text query without mutating input', () => {
    const view = buildChangelogView(SAMPLE, '0.3.0');

    const onlySec = filterChangelogView(view, { category: 'Security' });
    expect(onlySec.releases).toHaveLength(1);
    expect(onlySec.releases[0].version).toBe('Unreleased');
    expect(onlySec.releases[0].sections).toHaveLength(1);
    expect(onlySec.releases[0].sections[0].category).toBe('Security');

    const byVer = filterChangelogView(view, { version: 'v0.3.0' });
    expect(byVer.releases).toHaveLength(1);
    expect(byVer.releases[0].version).toBe('0.3.0');

    const byQuery = filterChangelogView(view, { query: 'iphone' });
    expect(byQuery.releases).toHaveLength(1);
    expect(byQuery.releases[0].version).toBe('0.2.0');
    expect(byQuery.totalEntries).toBe(1);

    const byPrefixedVersionQuery = filterChangelogView(view, { query: 'v0.3.0' });
    expect(byPrefixedVersionQuery.releases).toHaveLength(1);
    expect(byPrefixedVersionQuery.releases[0].version).toBe('0.3.0');

    // Original view stayed untouched
    expect(view.releases).toHaveLength(3);
  });
});
