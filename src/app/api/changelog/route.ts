import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  filterChangelogView,
  normaliseChangelogCategory,
} from '@/lib/release/changelogView';
import { loadChangelogView } from '@/lib/release/loadChangelog';
import { CHANGELOG_TYPES } from '@/lib/release/release';

const querySchema = z.object({
  version: z.string().trim().min(1).max(32).optional(),
  category: z.string().trim().min(1).max(32).optional(),
  q: z.string().trim().min(1).max(120).optional(),
});

/** Public: parsed MarketMitra changelog from CHANGELOG.md with optional version, category, and text filters. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    version: params.get('version')?.trim() || undefined,
    category: params.get('category')?.trim() || undefined,
    q: params.get('q')?.trim() || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid query parameters' },
      { status: 400 }
    );
  }

  let category = undefined;
  if (parsed.data.category) {
    const normalized = normaliseChangelogCategory(parsed.data.category);
    if (!normalized) {
      return NextResponse.json(
        {
          success: false,
          data: null,
          error: `Invalid category "${parsed.data.category}". Expected one of: ${CHANGELOG_TYPES.join(', ')}`,
        },
        { status: 400 }
      );
    }
    category = normalized;
  }

  let full;
  try {
    full = loadChangelogView();
  } catch (err) {
    console.error('Failed to load CHANGELOG.md:', err);
    return NextResponse.json(
      { success: false, data: null, error: 'Unable to load changelog' },
      { status: 500 }
    );
  }

  if (parsed.data.version) {
    const clean = parsed.data.version.toLowerCase().replace(/^v/, '');
    const exists = full.releases.some((r) =>
      clean === 'unreleased' ? r.isUnreleased : r.version.toLowerCase() === clean
    );
    if (!exists) {
      return NextResponse.json(
        { success: false, data: null, error: `Version "${parsed.data.version}" not found in changelog` },
        { status: 404 }
      );
    }
  }

  const data = filterChangelogView(full, {
    version: parsed.data.version,
    category,
    query: parsed.data.q,
  });

  return NextResponse.json(
    { success: true, data, error: null },
    { headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600' } }
  );
}
