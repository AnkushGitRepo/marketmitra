// Read-only access for Mitra chat to the platform's own GET API (ADR 0036, tightened in #726).
// Uses an explicit allow-list so a newly added GET route is never exposed to chat automatically.
// A defense-in-depth deny-list still blocks sensitive prefixes even if mistakenly listed. Only GET is ever issued.

export interface EndpointParam {
  readonly name: string;
  readonly in: 'path' | 'query';
}

export interface Endpoint {
  /** OpenAPI template, e.g. `/api/stock/{ticker}`. */
  readonly template: string;
  readonly summary: string;
  readonly params: readonly EndpointParam[];
}

interface OpenApiLike {
  readonly paths: Record<string, Record<string, { summary?: string; parameters?: ReadonlyArray<{ name: string; in: string }> }>>;
}

/** Prefixes (and exact paths) the chat can never reach, even though they are documented GETs. */
const DENIED: readonly string[] = [
  '/api/settings', // AI-key status, notification channels, guardrail settings
  '/api/cron', // scheduled jobs
  '/api/advisor', // local-only; has its own gated tools (ADR 0035)
  '/api/mitra/', // the chat's own conversations and files
  '/api/system', // operator routes only (logs, users with emails, costs, email status); the chat forwards the user's own session, so an admin's chat could otherwise read them into a model
  '/api/screener/export', // CSV download, not data for reasoning
  '/api/mcp',
  '/api/ai',
];

/** Explicit allow-list of GET endpoints Mitra chat may read (#726). Add new safe endpoints here deliberately. */
export const ALLOWED_PLATFORM_GET_PATHS: ReadonlySet<string> = new Set([
  '/api/alerts',
  '/api/alerts/uncovered',
  '/api/analysts',
  '/api/analysts/dispatch',
  '/api/analysts/{symbol}',
  '/api/bullion',
  '/api/cash',
  '/api/changelog',
  '/api/commodities',
  '/api/conviction',
  '/api/funds',
  '/api/funds/compare',
  '/api/funds/facets',
  '/api/funds/{code}',
  '/api/funds/{code}/nav',
  '/api/funds/{code}/peers',
  '/api/funds/{code}/xray',
  '/api/github/repo',
  '/api/holdings',
  '/api/insights/chart-overlay',
  '/api/journal',
  '/api/markets/overview',
  '/api/mitra-activity',
  '/api/news',
  '/api/notes',
  '/api/notifications',
  '/api/research/themes',
  '/api/screener',
  '/api/screener/facets',
  '/api/screener/sip',
  '/api/search',
  '/api/search/universe',
  '/api/status',
  '/api/stock/{ticker}',
  '/api/stock/{ticker}/candles',
  '/api/stock/{ticker}/live',
  '/api/stock/{ticker}/prices',
  '/api/stock/{ticker}/sip-history',
  '/api/tax',
  '/api/version',
  '/api/watchlists',
  '/api/what-if/scenarios',
  '/api/wishlists',
]);

const isDenied = (path: string) => DENIED.some((d) => path === d || path.startsWith(d.endsWith('/') ? d : `${d}/`));

export function buildCatalog(spec: OpenApiLike): Endpoint[] {
  const out: Endpoint[] = [];
  for (const [template, ops] of Object.entries(spec.paths)) {
    const get = ops.get;
    if (!get || !ALLOWED_PLATFORM_GET_PATHS.has(template) || isDenied(template)) continue;
    const params = (get.parameters ?? [])
      .filter((p): p is { name: string; in: 'path' | 'query' } => p.in === 'path' || p.in === 'query')
      .map((p) => ({ name: p.name, in: p.in }));
    out.push({ template, summary: get.summary ?? template, params });
  }
  return out;
}

/** Compact catalog for the system prompt. */
export function describeCatalog(catalog: readonly Endpoint[]): string {
  return catalog
    .map((e) => {
      const q = e.params.filter((p) => p.in === 'query').map((p) => p.name);
      const shown = q.length > 8 ? `${q.slice(0, 8).join(', ')}, …` : q.join(', ');
      return `GET ${e.template} — ${e.summary}${shown ? ` (query: ${shown})` : ''}`;
    })
    .join('\n');
}

const SEGMENT = /^[A-Za-z0-9._-]{1,60}$/;
const MAX_QUERY_VALUE = 200;
export const MAX_RESPONSE_CHARS = 12_000;

export type Resolved = { readonly ok: true; readonly pathAndQuery: string } | { readonly ok: false; readonly error: string };

/** Validates a model-supplied path + query string against the catalog and rebuilds a safe relative URL. */
export function resolveRequest(catalog: readonly Endpoint[], path: string, query: string | undefined): Resolved {
  if (!path.startsWith('/api/') || path.includes('?') || path.includes('#') || path.includes('..')) {
    return { ok: false, error: 'path must be a plain /api/... path without a query string' };
  }
  const segments = path.split('/').slice(1);
  const endpoint = catalog.find((e) => {
    const t = e.template.split('/').slice(1);
    return (
      t.length === segments.length &&
      t.every((seg, i) => (seg.startsWith('{') ? SEGMENT.test(segments[i]) : seg === segments[i]))
    );
  });
  if (!endpoint) return { ok: false, error: `not an available endpoint: ${path}` };

  const allowed = new Set(endpoint.params.filter((p) => p.in === 'query').map((p) => p.name));
  const out = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(query ?? '')) {
    if (!allowed.has(k)) return { ok: false, error: `unknown query parameter "${k}" for ${endpoint.template}` };
    if (v.length > MAX_QUERY_VALUE) return { ok: false, error: `query value for "${k}" is too long` };
    out.append(k, v);
  }
  const qs = out.toString();
  return { ok: true, pathAndQuery: qs ? `${path}?${qs}` : path };
}

/** Caps a response body so one call cannot flood the context window. */
export function truncateBody(body: string): { text: string; truncated: boolean } {
  return body.length <= MAX_RESPONSE_CHARS
    ? { text: body, truncated: false }
    : { text: body.slice(0, MAX_RESPONSE_CHARS), truncated: true };
}
