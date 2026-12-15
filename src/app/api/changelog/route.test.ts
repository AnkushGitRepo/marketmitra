import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as loadChangelogMod from '@/lib/release/loadChangelog';
import { GET } from './route';

function req(url: string): NextRequest {
  return new NextRequest(url);
}

describe('GET /api/changelog', () => {
  it('returns the full parsed changelog in the standard envelope with cache headers', async () => {
    const res = await GET(req('http://localhost:3000/api/changelog'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    const body = (await res.json()) as {
      success: boolean;
      data: {
        currentVersion: string;
        totalReleases: number;
        totalEntries: number;
        releases: Array<{ version: string; id: string }>;
      };
      error: string | null;
    };
    expect(body.success).toBe(true);
    expect(body.error).toBeNull();
    expect(body.data.currentVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.data.totalReleases).toBeGreaterThanOrEqual(5);
    expect(body.data.totalEntries).toBeGreaterThan(0);
    expect(body.data.releases.some((r) => r.version === body.data.currentVersion)).toBe(true);
  });

  it('treats blank query parameters as omitted rather than rejecting them', async () => {
    const res = await GET(req('http://localhost:3000/api/changelog?version=&category=&q='));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; data: { totalReleases: number } };
    expect(body.success).toBe(true);
    expect(body.data.totalReleases).toBeGreaterThanOrEqual(5);
  });

  it('filters by version, category, and free-text query case-insensitively', async () => {
    const res = await GET(req('http://localhost:3000/api/changelog?version=v0.6.0&category=added'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: {
        releases: Array<{
          version: string;
          sections: Array<{ category: string }>;
        }>;
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.releases).toHaveLength(1);
    expect(body.data.releases[0].version).toBe('0.6.0');
    expect(body.data.releases[0].sections.map((s) => s.category)).toEqual(['Added']);

    // Free-text search runs across every release and ignores case. (It must not rely on [Unreleased] having entries:
    // right after a release it is empty and the parser omits it.)
    const qRes = await GET(req('http://localhost:3000/api/changelog?q=SCREENER'));
    expect(qRes.status).toBe(200);
    const qBody = (await qRes.json()) as {
      success: boolean;
      data: { releases: Array<{ version: string; entryCount: number }> };
    };
    expect(qBody.success).toBe(true);
    expect(qBody.data.releases.length).toBeGreaterThan(0);
    expect(qBody.data.releases.every((r) => r.entryCount > 0)).toBe(true);
  });

  it('returns 404 when a requested version does not exist', async () => {
    const res = await GET(req('http://localhost:3000/api/changelog?version=9.9.9'));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { success: boolean; error: string | null };
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/9\.9\.9/);
  });

  it('returns 400 when category is invalid', async () => {
    const res = await GET(req('http://localhost:3000/api/changelog?category=bogus'));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { success: boolean; error: string | null };
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/Invalid category/);
  });

  it('returns a generic 500 error without leaking filesystem paths when loading fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loadSpy = vi.spyOn(loadChangelogMod, 'loadChangelogView').mockImplementationOnce(() => {
      throw new Error("ENOENT: no such file or directory, open '/var/task/CHANGELOG.md'");
    });

    try {
      const res = await GET(req('http://localhost:3000/api/changelog'));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { success: boolean; data: null; error: string | null };
      expect(body).toEqual({
        success: false,
        data: null,
        error: 'Unable to load changelog',
      });
      expect(consoleSpy).toHaveBeenCalled();
    } finally {
      loadSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });
});
