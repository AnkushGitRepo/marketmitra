// Pure OpenAPI helpers + code-sample builders for the REST reference (no React).

import { isPatReadRoute } from '@/lib/tokens/patPolicy';

export interface JsonSchema {
  type?: string;
  format?: string;
  enum?: unknown[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  minLength?: number;
  maxLength?: number;
}

export interface Param {
  name: string;
  in: 'query' | 'path';
  required?: boolean;
  description?: string;
  schema?: JsonSchema;
  example?: unknown;
}

export interface ResponseObj {
  $ref?: string;
  description?: string;
  content?: Record<string, { schema?: JsonSchema; example?: unknown }>;
}

export interface Operation {
  deprecated?: boolean;
  summary?: string;
  description?: string;
  tags?: string[];
  security?: Array<Record<string, string[]>>;
  parameters?: Param[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: JsonSchema; example?: unknown }>;
  };
  responses?: Record<string, ResponseObj>;
}

export interface OpenApiSpec {
  info: { title: string; version: string; description?: string };
  servers?: Array<{ url: string; description?: string }>;
  tags?: Array<{ name: string; description?: string }>;
  paths: Record<string, Record<string, Operation>>;
  components?: {
    schemas?: Record<string, unknown>;
    securitySchemes?: Record<string, { type: string; description?: string }>;
    responses?: Record<string, ResponseObj>;
  };
}

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export const METHOD_ORDER: Method[] = ['get', 'post', 'put', 'patch', 'delete'];

export interface Endpoint {
  path: string;
  method: Method;
  op: Operation;
  id: string;
}

/** True when a personal access token can call this operation (see `isPatReadRoute`), so samples may show a token. */
export function tokenReachable(method: Method, path: string): boolean {
  return isPatReadRoute(method.toUpperCase(), path);
}

/** No security requirement declared (the spec has no global one) means anyone can call it. */
export function isPublic(op: Operation): boolean {
  return op.security === undefined || (Array.isArray(op.security) && op.security.length === 0);
}

export function paramType(schema: JsonSchema | undefined): string {
  if (!schema) return 'string';
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (schema.type === 'array') return `${paramType(schema.items)}[]`;
  return schema.type ?? 'string';
}

export function jsonExample(op: Operation): string {
  const body = op.requestBody?.content?.['application/json'];
  if (!body) return '';
  const ex = body.example ?? exampleFromSchema(body.schema) ?? {};
  return JSON.stringify(ex, null, 2);
}

/** Synthesizes a plausible example value from a JSON Schema fragment — used
 * only where the spec has no literal `example`, so "Example Response" has
 * something concrete to show without inventing business data. */
export function exampleFromSchema(schema: JsonSchema | undefined, depth = 0): unknown {
  if (!schema || depth > 4) return null;
  if (schema.enum && schema.enum.length) return schema.enum[0];
  switch (schema.type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(schema.properties ?? {})) {
        out[key] = exampleFromSchema(sub, depth + 1);
      }
      return out;
    }
    case 'array':
      return [exampleFromSchema(schema.items, depth + 1)];
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return true;
    case 'string':
      if (schema.format === 'date-time') return '2026-09-29T00:00:00.000Z';
      return 'string';
    default:
      return null;
  }
}

export function fmt(value: unknown): string {
  if (typeof value !== 'string') return JSON.stringify(value, null, 2);
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    // SSE (the MCP endpoint): pull the JSON out of the `data:` line(s).
    const dataLines = value
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());
    if (dataLines.length) {
      try {
        return dataLines.map((d) => JSON.stringify(JSON.parse(d), null, 2)).join('\n\n');
      } catch {
        /* fall through */
      }
    }
    return value;
  }
}

/** Best 2xx response entry to show as "Example Response". */
export function primaryResponse(op: Operation): [string, ResponseObj] | null {
  const entries = Object.entries(op.responses ?? {});
  const ok = entries.find(([code]) => code.startsWith('2'));
  return ok ?? entries[0] ?? null;
}

// --- static example request builders (used by the Overview code samples —
// deliberately independent of the Try It Out tab's live, editable state) ---

/** Placeholder shown only until the page knows its real origin (SSR / first paint). */
export const DOC_HOST = 'https://your-deployment.example';

/** The base URL samples should use: the page's real origin, else the placeholder. */
export function resolveHost(origin?: string | null): string {
  const trimmed = (origin ?? '').trim().replace(/\/+$/, '');
  return trimmed || DOC_HOST;
}

export function exampleValueFor(p: Param): string {
  if (p.example != null) return String(p.example);
  if (p.schema?.enum?.length) return String(p.schema.enum[0]);
  return p.name;
}

/** `host` null gives a relative URL; otherwise an absolute one on that host. */
export function exampleUrl(path: string, op: Operation, host: string | null): string {
  let p = path;
  for (const pp of (op.parameters ?? []).filter((x) => x.in === 'path')) {
    p = p.replace(`{${pp.name}}`, encodeURIComponent(exampleValueFor(pp)));
  }
  const qp = (op.parameters ?? []).filter((x) => x.in === 'query' && (x.required || x.example != null));
  const qs = new URLSearchParams();
  for (const q of qp) qs.set(q.name, exampleValueFor(q));
  const query = qs.toString();
  const full = query ? `${p}?${query}` : p;
  return host === null ? full : `${host}${full}`;
}

/** Wraps a value in POSIX single quotes, escaping any embedded single quote safely (#726). */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface SendWarning {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
}

const AI_SPENDING_PATHS = [
  '/api/ai/',
  '/api/insights/',
  '/api/research',
  '/api/portfolio-import/extract',
];

/** Warning shown before the API explorer fires a real DELETE, AI-spending or scheduled-job request (#726). */
export function sendWarningFor(method: Method, path: string): SendWarning | null {
  const m = method.toLowerCase();
  // A cron route does its work on GET too, so the method says nothing about safety.
  if (path.startsWith('/api/cron/')) {
    return {
      title: 'Run a real scheduled job?',
      message: `This will send ${m.toUpperCase()} ${path}, which runs the job for real and may send emails or spend AI credit.`,
      confirmLabel: 'Run job',
    };
  }
  if (m === 'delete') {
    return {
      title: 'Send real DELETE request?',
      message: `This will send DELETE ${path} using your signed-in session and may permanently remove data.`,
      confirmLabel: 'Send DELETE',
    };
  }
  const isAiPath =
    m === 'post' &&
    (AI_SPENDING_PATHS.some((prefix) => path.startsWith(prefix)) ||
      /^\/api\/mitra\/conversations\/[^/]+\/messages$/.test(path));
  if (isAiPath) {
    return {
      title: 'Send real AI request?',
      message: `This will send POST ${path} using your signed-in session and spend your configured AI key.`,
      confirmLabel: 'Send request',
    };
  }
  return null;
}

export function curlSample(path: string, method: Method, op: Operation, host: string = DOC_HOST): string {
  const url = exampleUrl(path, op, host);
  const isMcp = path === '/api/mcp';
  const parts = [`curl -X ${method.toUpperCase()} ${shellQuote(url)}`];
  if (isMcp) parts.push(`-H 'Accept: application/json, text/event-stream'`);
  const body = jsonExample(op);
  if (body) {
    parts.push(`-H 'Content-Type: application/json'`);
    parts.push(`-d ${shellQuote(body.replace(/\n\s*/g, ' '))}`);
  }
  if (!isPublic(op)) parts.push(tokenReachable(method, path) ? `-H 'Authorization: Bearer $MARKETMITRA_TOKEN'` : `--cookie 'your Clerk session'`);
  return parts.join(' \\\n  ');
}

export function jsSample(path: string, method: Method, op: Operation, host: string = DOC_HOST): string {
  const url = exampleUrl(path, op, host);
  const body = jsonExample(op);
  const lines = [`const res = await fetch('${url}', {`, `  method: '${method.toUpperCase()}',`];
  const headers: string[] = [];
  if (!isPublic(op) && tokenReachable(method, path)) headers.push('Authorization: `Bearer ${process.env.MARKETMITRA_TOKEN}`');
  if (!isPublic(op) && !tokenReachable(method, path)) lines.push(`  credentials: 'include', // sends your Clerk session cookie`);
  if (body) headers.push(`'Content-Type': 'application/json'`);
  if (headers.length) lines.push(`  headers: { ${headers.join(', ')} },`);
  if (body) {
    lines.push(`  body: JSON.stringify(${body.replace(/\n/g, '\n  ')}),`);
  }
  lines.push(`});`, `const data = await res.json();`);
  return lines.join('\n');
}

export function pySample(path: string, method: Method, op: Operation, host: string = DOC_HOST): string {
  const url = `${host}${path.replace(/\{[^}]+\}/g, (m) => {
    const name = m.slice(1, -1);
    const p = (op.parameters ?? []).find((x) => x.in === 'path' && x.name === name);
    return p ? exampleValueFor(p) : name;
  })}`;
  const queryParams = (op.parameters ?? []).filter(
    (x) => x.in === 'query' && (x.required || x.example != null)
  );
  const body = jsonExample(op);
  const lines = ['import requests', ''];
  const fn = method === 'get' ? 'requests.get' : `requests.${method}`;
  lines.push(`res = ${fn}(`, `    '${url}',`);
  if (queryParams.length) {
    lines.push(
      `    params={${queryParams.map((q) => `'${q.name}': '${exampleValueFor(q)}'`).join(', ')}},`
    );
  }
  if (body) {
    lines.push(`    json=${body.replace(/\n/g, '\n    ')},`);
  }
  if (!isPublic(op)) {
    lines.push(
      tokenReachable(method, path)
        ? `    headers={'Authorization': f'Bearer {os.environ["MARKETMITRA_TOKEN"]}'},`
        : `    cookies={'__session': 'your Clerk session'},`
    );
  }
  lines.push(')', 'data = res.json()');
  if (!isPublic(op) && tokenReachable(method, path)) lines[0] = 'import os\nimport requests';
  return lines.join('\n');
}

export interface RunResult {
  status: number;
  statusText: string;
  ms: number;
  body: string;
  /** Unformatted response text and lower-cased headers, for check evaluation. */
  raw: string;
  headers: Record<string, string>;
  rateLimit?: string;
  ok: boolean;
}

/** The operation with each `$ref` response replaced by the shared component it names. */
function withSharedResponses(op: Operation, spec: OpenApiSpec): Operation {
  if (!op.responses) return op;
  const resolve = (r: ResponseObj): ResponseObj => {
    const name = r.$ref?.replace('#/components/responses/', '');
    return (name ? spec.components?.responses?.[name] : undefined) ?? r;
  };
  return { ...op, responses: Object.fromEntries(Object.entries(op.responses).map(([code, r]) => [code, resolve(r)])) };
}

export function listEndpoints(spec: OpenApiSpec): Endpoint[] {
  const list: Endpoint[] = [];
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const method of METHOD_ORDER) {
      const op = ops[method];
      // Deprecated aliases stay in openapi.json but would only duplicate the reference.
      if (op && !op.deprecated) list.push({ path, method, op: withSharedResponses(op, spec), id: `${method.toUpperCase()} ${path}` });
    }
  }
  return list;
}
