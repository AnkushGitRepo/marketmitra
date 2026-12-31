import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toolNames } from '@/lib/mcp/tools';
import { isPatReadRoute } from '@/lib/tokens/patPolicy';

interface SpecOperation {
  responses: Record<string, unknown>;
}

const ROOT = process.cwd();
const API_DIR = join(ROOT, 'src', 'app', 'api');

const spec = JSON.parse(readFileSync(join(ROOT, 'public', 'openapi.json'), 'utf8')) as {
  tags?: Array<{ name: string }>;
  components?: {
    responses?: Record<string, { headers?: Record<string, unknown>; content?: Record<string, { schema?: unknown }> }>;
  };
  paths: Record<string, Record<string, unknown>>;
};

/** `/api/holdings/{id}` -> `src/app/api/holdings/[id]/route.ts` */
function routeFileFor(apiPath: string): string {
  const rel = apiPath
    .replace(/^\/api\//, '')
    .replace(/\{([^}]+)\}/g, '[$1]');
  return join(API_DIR, rel, 'route.ts');
}

/** Every `route.ts` under src/app/api, as `/api/...` paths (dynamic segs -> {id}). */
function discoverRouteApiPaths(): string[] {
  const out: string[] = [];
  const walk = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), [...segments, entry.name]);
      } else if (entry.name === 'route.ts') {
        const path =
          '/api/' + segments.map((s) => s.replace(/^\[(.+)\]$/, '{$1}')).join('/');
        out.push(path.replace(/\/$/, '') || '/api');
      }
    }
  };
  walk(API_DIR, []);
  return out;
}

/** Whether a route's source exports a handler for the method, directly, by alias or by re-export. */
function exportsMethod(src: string, M: string): boolean {
  return (
    new RegExp(`export\\s+(async\\s+)?function\\s+${M}\\b`).test(src) ||
    new RegExp(`export\\s+const\\s+${M}\\b`).test(src) ||
    new RegExp(`\\bas\\s+${M}\\b`).test(src) || // export { handler as GET, ... }
    new RegExp(`export\\s*(const\\s*)?\\{[^}]*\\b${M}\\b[^}]*\\}`).test(src) // export { GET, POST } from './route'
  );
}

const documentedPaths = Object.keys(spec.paths);
const discoveredPaths = discoverRouteApiPaths();

describe('openapi.json ↔ route handlers', () => {
  it('every documented path has a matching route.ts', () => {
    for (const p of documentedPaths) {
      expect(() => readFileSync(routeFileFor(p), 'utf8'), `missing route for ${p}`).not.toThrow();
    }
  });

  it('every documented method is exported by its route.ts', () => {
    for (const [p, ops] of Object.entries(spec.paths)) {
      const src = readFileSync(routeFileFor(p), 'utf8');
      for (const method of Object.keys(ops)) {
        const M = method.toUpperCase();
        expect(exportsMethod(src, M), `${M} ${p} not exported by its route.ts`).toBe(true);
      }
    }
  });

  it('every route.ts is documented in openapi.json', () => {
    const undocumented = discoveredPaths.filter((p) => !documentedPaths.includes(p));
    expect(undocumented, `undocumented routes: ${undocumented.join(', ')}`).toEqual([]);
  });

  it('every tag used on an operation is declared in spec.tags', () => {
    const declared = new Set((spec.tags ?? []).map((t) => t.name));
    const used = new Set<string>();
    for (const ops of Object.values(spec.paths)) {
      for (const op of Object.values(ops)) {
        const tags = (op as { tags?: unknown }).tags;
        if (Array.isArray(tags)) {
          for (const tag of tags) if (typeof tag === 'string') used.add(tag);
        }
      }
    }
    const undeclared = [...used].filter((t) => !declared.has(t));
    expect(undeclared, `undeclared tags: ${undeclared.join(', ')}`).toEqual([]);
  });

  it('only declares bearerAuth on routes allowed by patPolicy.ts', () => {
    const mismatched: string[] = [];
    for (const [p, ops] of Object.entries(spec.paths)) {
      const samplePath = p.replace(/\{[^}]+\}/g, 'sample');
      for (const [method, op] of Object.entries(ops)) {
        const sec = (op as { security?: Array<Record<string, unknown>> }).security;
        if (Array.isArray(sec) && sec.some((entry) => 'bearerAuth' in entry)) {
          if (!isPatReadRoute(method.toUpperCase(), samplePath)) {
            mismatched.push(`${method.toUpperCase()} ${p}`);
          }
        }
      }
    }
    expect(mismatched, `bearerAuth declared on PAT-blocked routes: ${mismatched.join(', ')}`).toEqual([]);
  });
});

describe('deprecated /wishlists aliases', () => {
  const ops = ['get', 'post', 'put', 'patch', 'delete'];
  const aliasPaths = documentedPaths.filter((p) => p.startsWith('/api/wishlists'));

  it('every /api/wishlists path is documented as deprecated and mirrors its /api/watchlists path', () => {
    expect(aliasPaths.length).toBeGreaterThan(0);
    for (const alias of aliasPaths) {
      const primary = alias.replace('/api/wishlists', '/api/watchlists');
      expect(spec.paths[primary], `${primary} must exist for ${alias}`).toBeDefined();
      const aliasMethods = Object.keys(spec.paths[alias]).filter((m) => ops.includes(m)).sort();
      const primaryMethods = Object.keys(spec.paths[primary]).filter((m) => ops.includes(m)).sort();
      expect(aliasMethods, `${alias} methods`).toEqual(primaryMethods);
      for (const m of aliasMethods) expect((spec.paths[alias][m] as { deprecated?: boolean }).deprecated, `${m} ${alias}`).toBe(true);
    }
  });

  it('no primary /api/watchlists operation is marked deprecated', () => {
    for (const p of documentedPaths.filter((x) => x.startsWith('/api/watchlists'))) {
      for (const m of Object.keys(spec.paths[p]).filter((k) => ops.includes(k))) {
        expect((spec.paths[p][m] as { deprecated?: boolean }).deprecated).not.toBe(true);
      }
    }
  });
});

/** A route's source, following a `export { GET } from '...'` alias to the handler it names. */
function routeSource(apiPath: string): string {
  const file = routeFileFor(apiPath);
  const src = readFileSync(file, 'utf8');
  const target = src.match(/export\s*\{[^}]*\}\s*from\s*['"]([^'"]+)['"]/)?.[1];
  if (!target) return src;
  const resolved = target.startsWith('@/') ? join(ROOT, 'src', target.slice(2)) : join(dirname(file), target);
  return src + readFileSync(`${resolved}.ts`, 'utf8');
}

describe('outage responses', () => {
  it('documents the 502 and 503 a route answers with', () => {
    const missing: string[] = [];
    for (const [p, ops] of Object.entries(spec.paths)) {
      const src = routeSource(p);
      const documented = new Set(Object.values(ops).flatMap((op) => Object.keys((op as SpecOperation).responses)));
      for (const status of ['502', '503']) {
        const sent = new RegExp(`status:\\s*${status}\\b|,\\s*${status}\\)`).test(src);
        if (sent && !documented.has(status)) missing.push(`${p} ${status}`);
      }
    }
    expect(missing, `undocumented outage statuses: ${missing.join(', ')}`).toEqual([]);
  });
});

describe('rate limit responses', () => {
  const REF = '#/components/responses/RateLimited';
  // The proxy limits every /api route except these, which limit themselves where they need to (src/proxy.ts).
  const ownLimit = /^\/api\/(mcp|insights|ai|cron)(\/|$)/;

  it('documents 429 on every operation the proxy limits', () => {
    const missing = Object.entries(spec.paths)
      .filter(([p]) => !ownLimit.test(p))
      .flatMap(([p, ops]) =>
        Object.entries(ops)
          .filter(([, op]) => !(op as SpecOperation).responses['429'])
          .map(([m]) => `${m.toUpperCase()} ${p}`)
      );
    expect(missing, `operations without a 429: ${missing.join(', ')}`).toEqual([]);
  });

  it('describes the retry headers and body once, in components', () => {
    const limited = spec.components?.responses?.RateLimited;
    expect(Object.keys(limited?.headers ?? {})).toEqual(['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset']);
    expect(limited?.content?.['application/json']?.schema).toEqual({ $ref: '#/components/schemas/Envelope' });
    expect((spec.paths['/api/news'].get as SpecOperation).responses['429']).toEqual({ $ref: REF });
  });

  it('describes the JSON-RPC 429 of the MCP endpoint, which is not the envelope', () => {
    for (const method of ['get', 'post']) {
      expect((spec.paths['/api/mcp'][method] as SpecOperation).responses['429']).toEqual({ $ref: '#/components/responses/McpRateLimited' });
    }
    const limited = spec.components?.responses?.McpRateLimited;
    expect(Object.keys(limited?.headers ?? {})).toEqual(Object.keys(spec.components?.responses?.RateLimited.headers ?? {}));
    expect(JSON.stringify(limited?.content)).toContain('"jsonrpc"');
  });

  it('describes the refusals the MCP endpoint answers with', () => {
    expect(Object.keys((spec.paths['/api/mcp'].post as SpecOperation).responses)).toEqual(['200', '400', '403', '429']);
  });
});

describe('route handlers ↔ openapi.json', () => {
  const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

  it('documents every method a route.ts exports', () => {
    const missing = discoveredPaths.flatMap((p) => {
      const src = readFileSync(routeFileFor(p), 'utf8');
      return METHODS.filter((M) => exportsMethod(src, M) && !spec.paths[p]?.[M.toLowerCase()]).map((M) => `${M} ${p}`);
    });
    expect(missing, `undocumented methods: ${missing.join(', ')}`).toEqual([]);
  });
});

describe('agent discovery text', () => {
  const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
  const described = (spec.paths['/api/mcp'].post as { description: string }).description;

  it.each([
    ['the spec description of POST /api/mcp', described],
    ['public/llms.txt', read('public/llms.txt')],
    ['docs/api-surface.md', read('docs/api-surface.md')],
  ])('%s names every MCP tool', (_, text) => {
    expect(toolNames.filter((name) => !new RegExp(`\\b${name}\\b`).test(text))).toEqual([]);
  });

  it('tells a reader of the spec that access tokens exist', () => {
    expect((spec as { info?: { description?: string } }).info?.description).toContain('personal access token');
  });
});

describe('structural lint', () => {
  const operations = Object.entries(spec.paths).flatMap(([path, ops]) =>
    Object.entries(ops).map(([method, op]) => ({
      path,
      method,
      name: `${method.toUpperCase()} ${path}`,
      op: op as { operationId?: string; summary?: string; parameters?: Array<{ name: string; in: string; required?: boolean }> },
    }))
  );

  it('gives every operation a unique operationId built from its method and path', () => {
    const wrong = operations.filter(({ method, path, op }) => op.operationId !== operationIdFor(method, path)).map((o) => o.name);
    expect(wrong, `missing or unexpected operationId: ${wrong.join(', ')}`).toEqual([]);
    expect(new Set(operations.map((o) => o.op.operationId)).size).toBe(operations.length);
  });

  it('gives every operation a summary', () => {
    expect(operations.filter((o) => !o.op.summary).map((o) => o.name)).toEqual([]);
  });

  it('declares exactly the path parameters the path names, all required', () => {
    const wrong = operations
      .filter(({ path, op }) => {
        const named = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).sort();
        const declared = (op.parameters ?? []).filter((p) => p.in === 'path');
        return declared.some((p) => p.required !== true) || declared.map((p) => p.name).sort().join() !== named.join();
      })
      .map((o) => o.name);
    expect(wrong, `path parameters out of step: ${wrong.join(', ')}`).toEqual([]);
  });
});

/** `GET /api/funds/{code}/nav` -> `getFundsByCodeNav` */
function operationIdFor(method: string, path: string): string {
  const words = path
    .replace(/^\/api\//, '')
    .split('/')
    .flatMap((part) => (part.startsWith('{') ? ['by', part.slice(1, -1)] : part.split(/[^A-Za-z0-9]+/)));
  return method + words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}
