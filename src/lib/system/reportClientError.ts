// Browser side of error tracking (#1026): an error boundary tells the server what it caught, once per page load.

export type ErrorBoundaryName = 'app' | 'root';

const sent = new Set<string>();

/** Best effort and silent: the report must never add a second failure to the one on screen. */
export function reportClientError(error: unknown, boundary: ErrorBoundaryName): void {
  try {
    const e = (typeof error === 'object' && error !== null ? error : {}) as { name?: unknown; message?: unknown; digest?: unknown };
    const text = (value: unknown, max: number, fallback: string) => (typeof value === 'string' && value ? value.slice(0, max) : fallback);
    const body = JSON.stringify({
      name: text(e.name, 80, 'Error'),
      message: text(e.message, 500, 'No message'),
      path: window.location.pathname.slice(0, 200),
      boundary,
      ...(typeof e.digest === 'string' ? { digest: e.digest.slice(0, 64) } : {}),
    });
    if (sent.has(body)) return;
    sent.add(body);
    fetch('/api/system/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(
      () => undefined
    );
  } catch {
    // Nothing useful to do: the person already sees the error screen.
  }
}
