// Pure Keep a Changelog parser and filter helpers for `/changelog` and `GET /api/changelog`.
// Kept free of Node fs imports so client components can reuse filtering and types safely.

import { GITHUB_REPO_URL } from '@/lib/github/repoStats';
import { safeHref } from '@/lib/security/safeHref';
import { CHANGELOG_TYPES, parseChangelog, type ChangelogType } from './release';

export type ChangelogInlineToken =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'strong'; readonly v: string }
  | { readonly t: 'em'; readonly v: string }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'link'; readonly v: string; readonly href: string };

export interface ChangelogReference {
  readonly label: string;
  readonly href: string;
}

export interface ChangelogEntry {
  readonly id: string;
  readonly breaking: boolean;
  readonly tokens: readonly ChangelogInlineToken[];
  readonly plainText: string;
  readonly references: readonly ChangelogReference[];
}

export interface ChangelogSection {
  readonly category: ChangelogType;
  readonly items: readonly ChangelogEntry[];
}

export interface ChangelogRelease {
  readonly id: string;
  readonly version: string;
  readonly date: string | null;
  readonly yanked: boolean;
  readonly isUnreleased: boolean;
  readonly compareUrl: string | null;
  readonly entryCount: number;
  readonly sections: readonly ChangelogSection[];
}

export interface ChangelogViewData {
  readonly currentVersion: string;
  readonly totalReleases: number;
  readonly totalEntries: number;
  readonly unreleasedCount: number;
  readonly releases: readonly ChangelogRelease[];
}

export interface ChangelogFilters {
  readonly version?: string;
  readonly category?: ChangelogType;
  readonly query?: string;
}

const REFERENCE_DEF = /^\[([^\]\n]+)\]:\s*(\S+)\s*$/;
const VERSION_HEADING = /^## \[(\d+\.\d+\.\d+)\]\s*-\s*(\d{4}-\d{2}-\d{2})(?:\s+\[(YANKED)\])?$/i;
const TRAILING_PARENS = /\s*\(((?:(?:#\d+|\[#\d+\]\([^()\s]+\))(?:\s*,\s*(?:#\d+|\[#\d+\]\([^()\s]+\)))*))\)\s*$/;
const SINGLE_REF = /^(?:#(\d+)|\[#(\d+)\]\(([^)\s]+)\))$/;
const BREAKING_PREFIX = /^(?:\*\*Breaking:\*\*|Breaking:)\s*/i;
const SAFE_ROOT_RELATIVE = /^\/(?![/\\])[^\s]*$/;

const RELEASE_DATE_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Formats an ISO YYYY-MM-DD release date for display, or returns null when absent. */
export function formatChangelogDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return RELEASE_DATE_FORMATTER.format(date);
}

/** Validates an href for changelog markdown links: safe http(s) URLs or single-slash root-relative paths. */
export function safeChangelogHref(raw: string | null | undefined): string {
  if (!raw) return '#';
  const trimmed = raw.trim();
  if (SAFE_ROOT_RELATIVE.test(trimmed)) {
    try {
      const resolved = new URL(trimmed, 'https://marketmitra.invalid');
      if (resolved.origin === 'https://marketmitra.invalid') return trimmed;
    } catch {
      return '#';
    }
  }
  return safeHref(trimmed);
}

/** Extracts bottom `[label]: url` definitions from CHANGELOG.md, keeping only safe http(s) URLs. */
export function extractReferenceLinks(markdown: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const m = REFERENCE_DEF.exec(line.trim());
    if (!m) continue;
    const href = safeHref(m[2]);
    if (href !== '#') out[m[1]] = href;
  }
  return out;
}

function pushText(out: ChangelogInlineToken[], value: string): void {
  if (!value) return;
  const last = out[out.length - 1];
  if (last && last.t === 'text') {
    out[out.length - 1] = { t: 'text', v: last.v + value };
    return;
  }
  out.push({ t: 'text', v: value });
}

/** Parses `code`, **bold**, *italic*, and [label](url) inline markdown tokens safely. */
export function parseChangelogInline(raw: string): ChangelogInlineToken[] {
  const out: ChangelogInlineToken[] = [];
  const re = /(`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^()\s]+(?:\([^()]*\)[^()\s]*)*)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) pushText(out, raw.slice(last, m.index));
    if (m[2] !== undefined) {
      out.push({ t: 'code', v: m[2] });
    } else if (m[3] !== undefined) {
      out.push({ t: 'strong', v: m[3] });
    } else if (m[4] !== undefined) {
      out.push({ t: 'em', v: m[4] });
    } else if (m[5] !== undefined && m[6] !== undefined) {
      const href = safeChangelogHref(m[6]);
      if (href === '#') pushText(out, m[5]);
      else out.push({ t: 'link', v: m[5], href });
    }
    last = m.index + m[0].length;
  }

  if (last < raw.length) pushText(out, raw.slice(last));
  return out;
}

function tokensToPlainText(tokens: readonly ChangelogInlineToken[]): string {
  return tokens.map((t) => t.v).join('');
}

function extractTrailingReferences(raw: string): {
  body: string;
  references: ChangelogReference[];
} {
  const m = TRAILING_PARENS.exec(raw);
  if (!m) return { body: raw.trim(), references: [] };

  const parts = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return { body: raw.trim(), references: [] };

  const refs: ChangelogReference[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const refMatch = SINGLE_REF.exec(part);
    if (!refMatch) {
      return { body: raw.trim(), references: [] };
    }
    const num = refMatch[1] ?? refMatch[2];
    const label = `#${num}`;
    if (seen.has(label)) continue;
    seen.add(label);
    const explicitHref = refMatch[3] ? safeHref(refMatch[3]) : '#';
    const href = explicitHref !== '#' ? explicitHref : `${GITHUB_REPO_URL}/issues/${num}`;
    refs.push({ label, href });
  }

  return {
    body: raw.slice(0, m.index).trim(),
    references: refs,
  };
}

function parseEntry(rawBullet: string, idPrefix: string, index: number): ChangelogEntry {
  const normalized = rawBullet.replace(/\s+/g, ' ').trim();
  const { body: withoutRefs, references } = extractTrailingReferences(normalized);
  const breaking = BREAKING_PREFIX.test(withoutRefs);
  const body = breaking ? withoutRefs.replace(BREAKING_PREFIX, '').trim() : withoutRefs;
  const tokens = parseChangelogInline(body);
  return {
    id: `${idPrefix}-${index}`,
    breaking,
    tokens,
    plainText: tokensToPlainText(tokens),
    references,
  };
}

function normalizeCategory(heading: string): ChangelogType | null {
  const target = heading.trim().toLowerCase();
  return CHANGELOG_TYPES.find((c) => c.toLowerCase() === target) ?? null;
}

/** Normalizes a user-supplied category string (case-insensitive) to a Keep a Changelog category. */
export function normaliseChangelogCategory(raw: string): ChangelogType | null {
  return normalizeCategory(raw);
}

/** Parses the `### Added` / `### Fixed` / ... subsections within a release body. */
export function parseChangelogSections(body: string, idPrefix = 'entry'): ChangelogSection[] {
  if (!body.trim()) return [];
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const sections: { category: ChangelogType; bullets: string[] }[] = [];
  let current: { category: ChangelogType; bullets: string[] } | null = null;
  let activeBullet: string[] | null = null;

  const flushBullet = () => {
    if (current && activeBullet) {
      current.bullets.push(activeBullet.join(' ').trim());
      activeBullet = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const headingMatch = /^###\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushBullet();
      const cat = normalizeCategory(headingMatch[1]);
      if (cat) {
        current = { category: cat, bullets: [] };
        sections.push(current);
      } else {
        current = null;
      }
      continue;
    }

    if (!current) continue;

    if (/^-\s+/.test(trimmed)) {
      flushBullet();
      activeBullet = [trimmed.replace(/^-\s+/, '')];
    } else if (trimmed === '') {
      flushBullet();
    } else if (activeBullet && !trimmed.startsWith('<!--')) {
      activeBullet.push(trimmed);
    }
  }
  flushBullet();

  let seq = 0;
  return sections
    .filter((s) => s.bullets.length > 0)
    .map((s) => ({
      category: s.category,
      items: s.bullets.map((b) => parseEntry(b, `${idPrefix}-${s.category.toLowerCase()}`, ++seq)),
    }));
}

function lookupRefLink(links: Readonly<Record<string, string>>, key: string): string | null {
  if (links[key]) return links[key];
  const lower = key.toLowerCase();
  const found = Object.entries(links).find(([k]) => k.toLowerCase() === lower);
  return found ? found[1] : null;
}

function countEntries(sections: readonly ChangelogSection[]): number {
  return sections.reduce((sum, s) => sum + s.items.length, 0);
}

/** Builds the complete structured changelog model from raw `CHANGELOG.md` text. */
export function buildChangelogView(markdown: string, currentVersion: string): ChangelogViewData {
  const parsed = parseChangelog(markdown);
  const links = extractReferenceLinks(markdown);
  const releases: ChangelogRelease[] = [];

  const unreleasedSections = parseChangelogSections(parsed.unreleased, 'unreleased');
  const unreleasedCount = countEntries(unreleasedSections);
  if (unreleasedSections.length > 0) {
    releases.push({
      id: 'unreleased',
      version: 'Unreleased',
      date: null,
      yanked: false,
      isUnreleased: true,
      compareUrl: lookupRefLink(links, 'Unreleased'),
      entryCount: unreleasedCount,
      sections: unreleasedSections,
    });
  }

  for (const v of parsed.versions) {
    const headingMatch = VERSION_HEADING.exec(v.heading);
    const version = headingMatch ? headingMatch[1] : v.version;
    const date = headingMatch ? headingMatch[2] : null;
    const yanked = Boolean(headingMatch?.[3]) || /\[YANKED\]/i.test(v.heading);
    const sections = parseChangelogSections(v.body, `v${version}`);
    releases.push({
      id: `v${version}`,
      version,
      date,
      yanked,
      isUnreleased: false,
      compareUrl: lookupRefLink(links, version),
      entryCount: countEntries(sections),
      sections,
    });
  }

  return {
    currentVersion,
    totalReleases: parsed.versions.length,
    totalEntries: releases.reduce((sum, r) => sum + r.entryCount, 0),
    unreleasedCount,
    releases,
  };
}

function matchesVersion(release: ChangelogRelease, target: string): boolean {
  const clean = target.trim().toLowerCase().replace(/^v/, '');
  if (clean === 'unreleased') return release.isUnreleased;
  return release.version.toLowerCase() === clean;
}

/** Returns a filtered copy of the changelog data without mutating the source object. */
export function filterChangelogView(
  view: ChangelogViewData,
  filters: ChangelogFilters
): ChangelogViewData {
  const q = filters.query?.trim().toLowerCase() ?? '';
  const hasVersion = Boolean(filters.version && filters.version.trim() !== '');

  const filteredReleases: ChangelogRelease[] = [];

  for (const release of view.releases) {
    if (hasVersion && !matchesVersion(release, filters.version!)) continue;

    const releaseMatchesMeta =
      q !== '' &&
      (release.version.toLowerCase().includes(q) ||
        `v${release.version}`.toLowerCase().includes(q) ||
        (release.date?.toLowerCase().includes(q) ?? false));

    const nextSections: ChangelogSection[] = [];
    for (const section of release.sections) {
      if (filters.category && section.category !== filters.category) continue;
      if (q === '' || releaseMatchesMeta) {
        nextSections.push(section);
        continue;
      }

      const categoryMatches = section.category.toLowerCase().includes(q);
      const items = categoryMatches
        ? section.items
        : section.items.filter(
            (item) =>
              item.plainText.toLowerCase().includes(q) ||
              item.references.some((ref) => ref.label.toLowerCase().includes(q)) ||
              (item.breaking && 'breaking'.includes(q))
          );

      if (items.length > 0) {
        nextSections.push({ category: section.category, items });
      }
    }

    if (nextSections.length > 0) {
      filteredReleases.push({
        ...release,
        entryCount: countEntries(nextSections),
        sections: nextSections,
      });
    }
  }

  const unreleasedRelease = filteredReleases.find((r) => r.isUnreleased);

  return {
    currentVersion: view.currentVersion,
    totalReleases: filteredReleases.filter((r) => !r.isUnreleased).length,
    totalEntries: filteredReleases.reduce((sum, r) => sum + r.entryCount, 0),
    unreleasedCount: unreleasedRelease?.entryCount ?? 0,
    releases: filteredReleases,
  };
}
