// One JSON request to a provider, answering with the parsed body or the failure the chain should act on. The key travels only in the
// request headers; nothing from the request or the error body is put in the result.

import { classifyStatus } from './classify';
import type { ProviderFailure } from './types';

export type Fetch = typeof fetch;
export type JsonCall = { readonly ok: true; readonly json: unknown } | { readonly ok: false; readonly failure: ProviderFailure };

export async function callJson(doFetch: Fetch, url: string, init: RequestInit, signal: AbortSignal, now: number = Date.now()): Promise<JsonCall> {
  let response: Response;
  try {
    response = await doFetch(url, { ...init, signal });
  } catch {
    return { ok: false, failure: { kind: 'transient' } };
  }
  let text = '';
  try {
    text = await response.text();
  } catch {
    return { ok: false, failure: { kind: 'transient' } };
  }
  const failed = classifyStatus(response.status, response.headers.get('retry-after'), text, now);
  if (failed) return { ok: false, failure: failed };
  try {
    return { ok: true, json: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, failure: { kind: 'transient' } };
  }
}

export function jsonHeaders(extra: Record<string, string>): Record<string, string> {
  return { 'Content-Type': 'application/json', Accept: 'application/json', ...extra };
}
