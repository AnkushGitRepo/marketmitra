// Per-user in-flight concurrency guard for multi-call 300s research reports (#744).
// Prevents one user (or a leaked write token) from fanning out multiple parallel
// report runs against their AI key and the shared web-search quota on the same instance.

import { NextResponse } from 'next/server';

const inFlight = new Set<string>();

/**
 * Claim the user's single report slot on this instance. Returns an idempotent
 * release function, or `null` if the user already has a report in flight.
 */
export function tryAcquireReportSlot(userId: string): (() => void) | null {
  if (inFlight.has(userId)) return null;
  inFlight.add(userId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlight.delete(userId);
  };
}

/** HTTP 429 response when a user tries to start a second concurrent report. */
export function reportBusyResponse(): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'Another research report is already running. Wait for it to finish before starting a new one.',
    },
    { status: 429 }
  );
}

/** Wraps an async iterable so `release` runs in `finally` whether it finishes, throws, or aborts. */
export async function* withReportRelease<T>(stream: AsyncIterable<T>, release: () => void): AsyncGenerator<T> {
  try {
    for await (const item of stream) yield item;
  } finally {
    release();
  }
}
