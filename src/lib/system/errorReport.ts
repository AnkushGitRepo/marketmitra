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
/** New, different errors kept per source in one hour; repeats of a known one are only counted. Browser reports are input any
 * signed-in person can send, so they get far less room and cannot push the scheduled jobs' entries off the System page. */
const MAX_DISTINCT_PER_HOUR: Readonly<Record<ErrorSource, number>> = { 'error:server': 40, 'error:client': 10 };
/** One instance writes the same error at most this often, so a crash loop does not become a write loop. */
const REPEAT_QUIET_MS = 10_000;
const MAX_REMEMBERED = 200;
const GATE_TIMEOUT_MS = 3000;

/** Applied in order: whole addresses first, then anything quoted or braced, then names, identifiers and figures. */
const SCRUBS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]'],
  [/\?[^\s"')]*=[^\s"')]*/g, ''],
  [/[^\s"'<>():]+@[^\s"'<>():]+\.[a-z]{2,}/gi, '[email]'],
  [/\{.*\}/g, '[object]'],
  [/(["`])(?:(?!\1).)*\1/g, '[value]'],
  // An apostrophe between two letters is part of a word, inside quotes or out.
  [/(?<![a-z])'(?:[^']|(?<=[a-z])'(?=[a-z]))*'(?![a-z])/gi, '[value]'],
  // Whatever is still open was cut off or never closed, so what follows it cannot be told apart from content.
  [/(?:[{"`]|(?<![a-z])'|'(?![a-z])).*/i, '[cut]'],
  [/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH) (?!\[)\S+/g, '$1 [host]'],
  [/\b(?:[\w-]+\.){2,}[a-z]{2,}\b(?::\d+)?/gi, '[host]'],
  [/\b[\w-]+\.(?:com|net|org|io|in|tech|dev|app|ai|co|cloud|internal|local|run|sh)\b(?::\d+)?/gi, '[host]'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b(?::\d+)?/g, '[host]'],
  [/\b(user(?:name)?|role)(\s*[=:]\s*|\s+)(?!(?:is|was|not|has|does|cannot|agent|id)\b)[^\s,;)[]+/gi, '$1$2[name]'],
  [/\b(?:user|org|sess)_\w+|\bmm_pat_\S+/g, '[id]'],
  // Lower-case words joined by underscores are how database users and roles are named.
  [/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, '[name]'],
  [/\b(?=[\w+/=-]*\d)[\w+/=-]{16,}/g, '[id]'],
  [/\d[\d,.]{2,}\d/g, '[number]'],
];

/** A property name after "reading" or "setting" is code, and is what makes a TypeError findable. */
const PROPERTY = /(?<=\b(?:reading|setting) )'[\w$]{1,40}'/g;

export function sanitizeErrorMessage(message: string): string {
  // Control characters go first: they mark where a kept property name is put back.
  const oneLine = message.slice(0, 2000).replace(/[\s\u0000-\u001f]+/g, ' ');
  const kept = oneLine.match(PROPERTY) ?? [];
  let next = 0;
  const masked = oneLine.replace(PROPERTY, () => `\u0001${next++}\u0001`);
  const scrubbed = SCRUBS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), masked);
  return scrubbed.replace(/\u0001(\d+)\u0001/g, (_, i: string) => kept[Number(i)] ?? '').slice(0, MAX_MESSAGE_CHARS);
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
      maxPerHour: MAX_DISTINCT_PER_HOUR[source],
    });
  } catch (err) {
    console.error('[errorReport] could not record an error', err instanceof Error ? err.name : 'unknown error');
  }
}
