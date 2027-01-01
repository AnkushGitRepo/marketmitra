import { describe, expect, it } from 'vitest';
import { reportBusyResponse, tryAcquireReportSlot, withReportRelease } from './reportLock';

describe('reportLock (#744)', () => {
  it('allows one in-flight report per user and isolates different users', () => {
    const r1 = tryAcquireReportSlot('u1');
    expect(r1).not.toBeNull();
    expect(tryAcquireReportSlot('u1')).toBeNull();

    const r2 = tryAcquireReportSlot('u2');
    expect(r2).not.toBeNull();

    r1!();
    r1!(); // idempotent
    const r1Again = tryAcquireReportSlot('u1');
    expect(r1Again).not.toBeNull();
    r1Again!();
    r2!();
  });

  it('releases the slot when the stream completes or throws', async () => {
    const r1 = tryAcquireReportSlot('u-stream');
    expect(r1).not.toBeNull();
    async function* failing(): AsyncGenerator<number> {
      yield 1;
      throw new Error('boom');
    }
    const items: number[] = [];
    await expect(async () => {
      for await (const x of withReportRelease(failing(), r1!)) items.push(x);
    }).rejects.toThrow('boom');
    expect(items).toEqual([1]);

    const r2 = tryAcquireReportSlot('u-stream');
    expect(r2).not.toBeNull();
    r2!();
  });

  it('returns HTTP 429 with a plain message when busy', async () => {
    const res = reportBusyResponse();
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/already running/i);
  });
});
