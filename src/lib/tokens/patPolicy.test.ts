import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PAT_PUBLIC_ROUTES, PAT_SESSION_ROUTES, isPatReadRoute } from './patPolicy';

const spec = JSON.parse(readFileSync(join(process.cwd(), 'public', 'openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { security?: Array<Record<string, unknown>> }>>;
};
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const listed: readonly string[] = [...PAT_SESSION_ROUTES, ...PAT_PUBLIC_ROUTES];
/** A concrete URL for a documented template; the value cannot collide with a static segment. */
const concrete = (template: string) => template.replace(/\{[^}]+\}/g, 'x1');

describe('isPatReadRoute (default deny)', () => {
  it('allows GET and HEAD on every listed route', () => {
    for (const r of listed) {
      expect(isPatReadRoute('GET', concrete(r)), r).toBe(true);
      expect(isPatReadRoute('HEAD', concrete(r)), r).toBe(true);
    }
    expect(isPatReadRoute('GET', '/api/holdings/')).toBe(true);
    expect(isPatReadRoute('GET', '/api/stock/M%26M/prices')).toBe(true);
  });

  it('refuses every write method, listed route or not', () => {
    for (const r of listed) {
      for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(isPatReadRoute(m, concrete(r)), `${m} ${r}`).toBe(false);
    }
  });

  it('refuses every documented operation that is not listed', () => {
    for (const [template, ops] of Object.entries(spec.paths)) {
      for (const m of Object.keys(ops).filter((k) => METHODS.includes(k))) {
        const expected = m === 'get' && listed.includes(template);
        expect(isPatReadRoute(m.toUpperCase(), concrete(template)), `${m} ${template}`).toBe(expected);
      }
    }
  });

  it.each([
    '/api/ai/chat',
    '/api/insights/chart-overlay',
    '/api/mitra/conversations',
    '/api/mitra/memories',
    '/api/mitra/files/x1',
    '/api/mitra-activity',
    '/api/funds/x1/xray',
    '/api/advisor/plan',
    '/api/analysts',
    '/api/settings/tokens',
    '/api/system/users',
    '/api/cron/advisor-review',
    '/api/mcp',
    '/api/a-route-added-tomorrow',
  ])('refuses GET %s', (path) => expect(isPatReadRoute('GET', path)).toBe(false));

  it('refuses anything it has to interpret: case, encoding, doubled slashes, dot segments', () => {
    for (const p of [
      '/API/holdings',
      '/api//holdings',
      '/api/%68oldings',
      '/api/holdings/../settings/tokens',
      '/api/stock/..',
      '/api/stock/%2e%2e',
      '/api/holdingsx',
      '/api/holdings/x1',
      '/holdings',
    ]) expect(isPatReadRoute('GET', p), p).toBe(false);
  });
});

describe('the list agrees with the code and the docs', () => {
  it('lists only documented GET routes', () => {
    for (const r of listed) expect(spec.paths[r]?.get, r).toBeDefined();
  });

  it('openapi.json offers a token on exactly the listed session routes', () => {
    const offered = Object.entries(spec.paths).flatMap(([p, ops]) =>
      Object.entries(ops)
        .filter(([, op]) => op.security?.some((s) => 'bearerAuth' in s))
        .map(([m]) => `${m} ${p}`)
    );
    expect(offered.sort()).toEqual(PAT_SESSION_ROUTES.map((r) => `get ${r}`).sort());
  });

  // The second layer: `getCurrentUserId` refuses a token unless the handler opts in.
  it('only the GET handlers of listed session routes opt in to tokens', () => {
    const api = join(process.cwd(), 'src', 'app', 'api');
    const optIns: string[] = [];
    for (const file of readdirSync(api, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('route.ts')) continue;
      const source = readFileSync(join(api, file), 'utf8');
      for (const block of source.split(/^(?=export )/m)) {
        if (!/allowPat:\s*true/.test(block)) continue;
        const method = /^export (?:async )?function (\w+)/.exec(block)?.[1] ?? '?';
        const path = `/api/${file.replace(/\/route\.ts$/, '').replace(/\[([^\]]+)\]/g, '{$1}')}`;
        optIns.push(`${method} ${path}`);
      }
    }
    // The deprecated /api/wishlists alias re-exports the /api/watchlists handler.
    const handlers = PAT_SESSION_ROUTES.filter((r) => r !== '/api/wishlists').map((r) => `GET ${r}`);
    expect(optIns.sort()).toEqual(handlers.sort());
  });
});
