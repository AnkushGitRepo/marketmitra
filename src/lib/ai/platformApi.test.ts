import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { MAX_RESPONSE_CHARS, buildCatalog, describeCatalog, resolveRequest, truncateBody } from './platformApi';

const spec = JSON.parse(readFileSync(join(process.cwd(), 'public', 'openapi.json'), 'utf8'));
const catalog = buildCatalog(spec);
const has = (t: string) => catalog.some((e) => e.template === t);

describe('buildCatalog (real openapi.json)', () => {
  it('exposes the data endpoints the chat should read', () => {
    for (const t of ['/api/holdings', '/api/stock/{ticker}', '/api/news', '/api/screener', '/api/alerts', '/api/notes', '/api/watchlists', '/api/search', '/api/status']) {
      expect(has(t), t).toBe(true);
    }
  });

  it('never exposes settings, cron, advisor, the chat itself, logs or exports', () => {
    for (const e of catalog) {
      expect(e.template, e.template).not.toMatch(/^\/api\/(settings|cron|advisor|mitra\/|mcp|ai)/);
    }
    expect(has('/api/system/logs')).toBe(false);
    for (const t of ['/api/system/users', '/api/system/costs', '/api/system/emails/status']) expect(has(t), t).toBe(false);
    expect(catalog.filter((e) => e.template.startsWith('/api/system'))).toEqual([]);
    expect(has('/api/screener/export')).toBe(false);
    expect(has('/api/funds/export')).toBe(false);
    expect(has('/api/cost-controls/operator-ai')).toBe(false);
  });

  it('never exposes a newly documented GET route unless it is explicitly allow-listed (#726)', () => {
    const synthetic = { paths: { '/api/brand-new-secret-read': { get: { summary: 'Unlisted' } }, '/api/holdings': { get: { summary: 'Holdings' } } } };
    expect(buildCatalog(synthetic).map((e) => e.template)).toEqual(['/api/holdings']);
  });

  it('only ever lists GET operations (writes are not in the catalog)', () => {
    const getPaths = Object.entries(spec.paths as Record<string, Record<string, unknown>>)
      .filter(([, ops]) => ops.get)
      .map(([p]) => p);
    for (const e of catalog) expect(getPaths).toContain(e.template);
  });

  it('describes every endpoint compactly', () => {
    const text = describeCatalog(catalog);
    expect(text.split('\n')).toHaveLength(catalog.length);
    expect(text).toContain('GET /api/stock/{ticker}');
  });
});

describe('resolveRequest', () => {
  it('accepts a concrete path and a declared query', () => {
    expect(resolveRequest(catalog, '/api/stock/TCS', undefined)).toEqual({ ok: true, pathAndQuery: '/api/stock/TCS' });
    expect(resolveRequest(catalog, '/api/screener', 'pe_max=25&sector=Information%20Technology')).toEqual({
      ok: true,
      pathAndQuery: '/api/screener?pe_max=25&sector=Information+Technology',
    });
  });

  it('rejects undocumented, denied and non-/api paths', () => {
    for (const p of ['/api/settings/ai', '/api/cron/evaluate-alerts', '/api/advisor/policy', '/api/mitra/conversations', '/api/nope', '/dashboard', 'https://evil.example/api/holdings', '//evil.example/api/holdings']) {
      expect(resolveRequest(catalog, p, undefined).ok, p).toBe(false);
    }
  });

  it('rejects traversal, embedded queries, odd segments and extra depth', () => {
    for (const p of ['/api/stock/../settings/ai', '/api/stock/TCS?x=1', '/api/stock/TCS#a', '/api/stock/T%2FCS', '/api/stock/TCS/extra', '/api/stock/' + 'A'.repeat(61)]) {
      expect(resolveRequest(catalog, p, undefined).ok, p).toBe(false);
    }
  });

  it('rejects unknown or oversized query parameters', () => {
    expect(resolveRequest(catalog, '/api/news', 'evil=1').ok).toBe(false);
    expect(resolveRequest(catalog, '/api/news', `symbols=${'x'.repeat(201)}`).ok).toBe(false);
    expect(resolveRequest(catalog, '/api/holdings', 'x=1').ok).toBe(false);
  });
});

describe('truncateBody', () => {
  it('passes small bodies through and caps large ones', () => {
    expect(truncateBody('{"a":1}')).toEqual({ text: '{"a":1}', truncated: false });
    const big = truncateBody('x'.repeat(MAX_RESPONSE_CHARS + 5));
    expect(big.truncated).toBe(true);
    expect(big.text).toHaveLength(MAX_RESPONSE_CHARS);
  });
});

describe('buildCatalog and admin-only routes', () => {
  // The chat forwards the user's own session, so an admin's chat could read an operator route into a model.
  it('holds no route whose handler is admin, operator or cron only', () => {
    const reachable = catalog
      .map((e) => e.template)
      .filter((template) => {
        const segments = template.slice('/api/'.length).replace(/\{([^}]+)\}/g, '[$1]');
        const src = readFileSync(join(process.cwd(), 'src', 'app', 'api', segments, 'route.ts'), 'utf8');
        return /isAdminUser|requireAdmin|advisorGate|authorizeCron|bearerMatches/.test(src);
      });
    expect(reachable).toEqual([]);
  });
});

/** `src/app/api/system/logs/route.ts` -> `/api/system/logs`, for every route that asks whether the caller is an operator. */
function operatorRoutes(): string[] {
  const apiDir = join(process.cwd(), 'src', 'app', 'api');
  return readdirSync(apiDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(`${sep}route.ts`))
    .filter((file) => /\b(isAdminUser|requireAdmin|advisorGate)\b/.test(readFileSync(join(apiDir, file), 'utf8')))
    .map((file) => `/api/${relative(apiDir, join(apiDir, file, '..')).split(sep).join('/').replace(/\[([^\]]+)\]/g, '{$1}')}`);
}

describe('operator routes and the chat catalog (#726)', () => {
  it('keeps every route that checks for an operator out of reach, because the chat sends the user session', () => {
    const routes = operatorRoutes();
    expect(routes).toContain('/api/system/logs');
    expect(routes.filter(has)).toEqual([]);
  });
});
