import type { ReportEvent } from './chapters';

/**
 * The report as newline-delimited JSON events (`application/x-ndjson`), one per chapter as it finishes.
 * When the reader goes away (closed tab, abort) the generator is stopped, so no further chapter is started or sent (#742),
 * and `abort` is fired so the model calls already running stop spending the reader's key (#744).
 */
export function ndjsonResponse(events: AsyncGenerator<ReportEvent>, abort?: AbortController): Response {
  const encoder = new TextEncoder();
  let cancelled = false;
  const line = (event: ReportEvent): Uint8Array => encoder.encode(`${JSON.stringify(event)}\n`);
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of events) {
          if (cancelled) break;
          controller.enqueue(line(event));
        }
      } catch {
        if (!cancelled) controller.enqueue(line({ type: 'error', message: 'The report stopped unexpectedly. Try again.' }));
      } finally {
        if (!cancelled) controller.close();
      }
    },
    async cancel() {
      cancelled = true;
      abort?.abort();
      await events.return(undefined).catch(() => undefined);
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}
