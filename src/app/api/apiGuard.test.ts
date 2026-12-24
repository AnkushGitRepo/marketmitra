import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Hosted API routes are not protected by the proxy: each handler has to ask who the caller is. A new route that forgets
// to is silently public, so every route file must either use one of the guards below, re-export a handler that does,
// or be listed as public on purpose.

const API_DIR = __dirname;
const GUARD = /getCurrentUserId|authorizeCron|bearerMatches|advisorGate|requireAdmin|isAdminUser|withRateLimit|CRON_SECRET/;
const RE_EXPORT_ONLY = /^\s*(\/\/[^\n]*\n)*\s*export\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?\s*$/;

/** Public on purpose: shared market data, status and the one-click email links. Add a route here only with a reason. */
const PUBLIC_ROUTES: readonly string[] = [
  'changelog',
  'commodities',
  'cost-controls/operator-ai', // yes/no for the data service; says nothing about any user
  'email/unsubscribe', // signed token in the link
  'funds',
  'github/repo',
  'markets/overview',
  'news',
  'research/themes',
  'screener',
  'search',
  'status',
  'stock',
  'version',
];

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === 'route.ts' ? [full] : [];
  });
}

const isPublic = (rel: string) => PUBLIC_ROUTES.some((p) => rel === `${p}/route.ts` || rel.startsWith(`${p}/`));

describe('every API route decides who may call it', () => {
  const files = routeFiles(API_DIR);

  it('finds the route files', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('uses a guard, re-exports a guarded handler, or is listed as public', () => {
    const unguarded = files
      .map((f) => ({ rel: relative(API_DIR, f).split(sep).join('/'), src: readFileSync(f, 'utf8') }))
      .filter(({ rel, src }) => !GUARD.test(src) && !RE_EXPORT_ONLY.test(src) && !isPublic(rel))
      .map(({ rel }) => rel);
    expect(unguarded, `these routes have no auth guard and are not in PUBLIC_ROUTES: ${unguarded.join(', ')}`).toEqual([]);
  });
});
