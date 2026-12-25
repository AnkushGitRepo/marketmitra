import { describe, expect, it } from 'vitest';
import type { ReportEvent } from './chapters';
import { ndjsonResponse } from './ndjsonResponse';

const ev = (n: number): ReportEvent => ({ type: 'error', message: `e${n}` });

describe('ndjsonResponse', () => {
  it('writes one JSON line per event', async () => {
    async function* gen(): AsyncGenerator<ReportEvent> {
      yield ev(1);
      yield ev(2);
    }
    const text = await ndjsonResponse(gen()).text();
    expect(text.trim().split('\n').map((l) => JSON.parse(l).message)).toEqual(['e1', 'e2']);
  });

  it('answers a thrown generator with an error event instead of hanging', async () => {
    async function* gen(): AsyncGenerator<ReportEvent> {
      throw new Error('boom');
    }
    const text = await ndjsonResponse(gen()).text();
    expect(JSON.parse(text.trim()).type).toBe('error');
  });

  it('stops the generator when the reader cancels', async () => {
    let finished = false;
    let produced = 0;
    async function* gen(): AsyncGenerator<ReportEvent> {
      try {
        for (let i = 0; i < 1000; i += 1) {
          produced += 1;
          yield ev(i);
          await new Promise((r) => setTimeout(r, 1));
        }
      } finally {
        finished = true;
      }
    }
    const reader = ndjsonResponse(gen()).body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 20));
    expect(finished).toBe(true);
    expect(produced).toBeLessThan(1000);
  });

  it('aborts the running model calls when the reader cancels', async () => {
    async function* gen(): AsyncGenerator<ReportEvent> {
      yield ev(1);
      yield ev(2);
    }
    const abort = new AbortController();
    const reader = ndjsonResponse(gen(), abort).body!.getReader();
    await reader.read();
    expect(abort.signal.aborted).toBe(false);
    await reader.cancel();
    expect(abort.signal.aborted).toBe(true);
  });
});
