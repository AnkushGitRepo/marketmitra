// Error tracking in the event log (#1026): what is kept about a failure, with anything that could identify a person or
// open a door taken out first. Only the route pattern is kept, never the address, headers or body of a request.

import { createHash } from 'node:crypto';
import { isHosted } from '@/lib/deployment-mode';
import { API_DOCS_PATH, APP_PAGE_SEGMENTS } from '@/lib/routes';
import { logRepeatedEvent } from './eventLog';
import { statusHistoryWriter } from './sharedData';
import { withTimeout } from './timeout';
import { mayRecordStatus } from './uptimeStore';

export type ErrorSource = 'error:server' | 'error:client';

export interface ErrorReport {
  readonly source: ErrorSource;
  /** Whatever was thrown; it need not be an `Error`. */
  readonly error: unknown;
  /** A route pattern such as `/stock/[ticker]`, never a requested address. */
  readonly route: string;
  readonly meta?: Readonly<Record<string, string>>;
}

const MAX_MESSAGE_CHARS = 200;
/** New, different errors kept per source in one hour; repeats of a known one are only counted. */
const MAX_DISTINCT_PER_HOUR = 40;
/** One instance writes the same error at most this often, so a crash loop does not become a write loop. */
const REPEAT_QUIET_MS = 10_000;
const MAX_REMEMBERED = 200;
const GATE_TIMEOUT_MS = 3000;

/** Applied in order: whole addresses first, then anything quoted or braced, then identifiers and figures. */
const SCRUBS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]'],
  [/\?[^\s"')]*=[^\s"')]*/g, ''],
  [/[^\s"'<>():]+@[^\s"'<>():]+\.[a-z]{2,}/gi, '[email]'],
  [/\{.*\}/g, '{…}'],
  // A property name after "reading" or "setting" is code, and is what makes a TypeError findable.
  [/(?<!(?:reading|setting) )(["'`])(?:(?!\1).)*\1(?![a-z])/gi, '[value]'],
  [/\b(?:user|org|sess)_\w+|\bmm_pat_\S+/g, '[id]'],
  [/\b(?=[\w+/=-]*\d)[\w+/=-]{16,}/g, '[id]'],
  [/\d[\d,.]{2,}\d/g, '[number]'],
];

export function sanitizeErrorMessage(message: string): string {
  const oneLine = message.slice(0, 2000).replace(/\s+/g, ' ');
  return SCRUBS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), oneLine).slice(0, MAX_MESSAGE_CHARS);
}

const KNOWN_SEGMENTS: ReadonlySet<string> = new Set([...APP_PAGE_SEGMENTS, 'dashboard', 'onboarding', API_DOCS_PATH.slice(1)]);
const DYNAMIC: Readonly<Record<string, string>> = { stock: '[ticker]', index: '[name]' };

/** A page address as its pattern, so what a person was looking at is not kept. */
export function routePattern(pathname: string): string {
  const [first, ...rest] = pathname.split(/[?#]/)[0].split('/').filter(Boolean);
  if (!first) return '/';
  if (!KNOWN_SEGMENTS.has(first)) return '/other';
  const tail = DYNAMIC[first] ? rest.slice(0, 1).map(() => DYNAMIC[first]) : rest.map((p) => (/^[a-z][a-z-]{0,29}$/.test(p) ? p : '[id]'));
  return `/${[first, ...tail].join('/')}`;
}

/** Next's route file (`/(app)/stock/[ticker]/page`) as the route it serves. */
export function routeFromRoutePath(routePath: string): string {
  const route = routePath
    .replace(/^\/app(?=\/)/, '')
    .replace(/\/\([^/]*\)/g, '')
    .replace(/\/(page|route)$/, '');
  return route || '/';
}

function describeError(error: unknown): { name: string; message: string; digest?: string } {
  const e = (typeof error === 'object' && error !== null ? error : {}) as { name?: unknown; message?: unknown; digest?: unknown };
  const name = typeof e.name === 'string' && /^[A-Za-z]\w{0,40}$/.test(e.name) ? e.name : 'Error';
  const raw = typeof error === 'string' ? error : typeof e.message === 'string' ? e.message : '';
  const digest = typeof e.digest === 'string' && /^[\w.@-]{1,64}$/.test(e.digest) ? e.digest : undefined;
  return { name, message: sanitizeErrorMessage(raw) || 'No message', digest };
}

const recent = new Map<string, number>();

export function resetErrorThrottle(): void {
  recent.clear();
}

function seenJustNow(key: string): boolean {
  const now = Date.now();
  const last = recent.get(key);
  if (last !== undefined && now - last < REPEAT_QUIET_MS) return true;
  if (recent.size >= MAX_REMEMBERED) recent.clear();
  recent.set(key, now);
  return false;
}

/** Never rejects. A deployment that may not write to the public site's log (ADR 0029, #895) records nothing. */
export async function recordError({ source, error, route, meta }: ErrorReport): Promise<void> {
  try {
    const { name, message, digest } = describeError(error);
    // A server component error reaches the browser with one generic message, so there the digest tells errors apart.
    const identity = [route, name, message, source === 'error:client' ? digest : undefined];
    const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 16);
    if (seenJustNow(`${source}:${key}`)) return;
    if (!(await withTimeout(mayRecordStatus(statusHistoryWriter(isHosted())), GATE_TIMEOUT_MS))) return;
    await logRepeatedEvent({
      level: 'error',
      source,
      message: `${name}: ${message} (${route})`,
      meta: { route, ...meta, ...(digest ? { digest } : {}) },
      key,
      maxPerHour: MAX_DISTINCT_PER_HOUR,
    });
  } catch (err) {
    console.error('[errorReport] could not record an error', err instanceof Error ? err.name : 'unknown error');
  }
}
