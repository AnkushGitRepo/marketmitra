import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockClaimOperatorAiCall = vi.fn();
const mockAddUsage = vi.fn();

vi.mock('./gate', () => ({
  claimOperatorAiCall: () => mockClaimOperatorAiCall(),
}));

vi.mock('./ledger', () => ({
  OPERATOR: 'operator',
  addUsage: (...args: unknown[]) => mockAddUsage(...args),
}));

import { SpendBlockedError, usageMiddleware } from './meter';

describe('usageMiddleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockClaimOperatorAiCall.mockResolvedValue({ ok: true });
    mockAddUsage.mockResolvedValue(undefined);
  });

  it('blocks operator generate calls with SpendBlockedError when gate refuses', async () => {
    mockClaimOperatorAiCall.mockResolvedValue({ ok: false, reason: 'Operator AI is paused.' });
    const doGenerate = vi.fn();
    const mw = usageMiddleware('operator');

    await expect(mw.wrapGenerate!({ doGenerate } as never)).rejects.toThrow(SpendBlockedError);
    expect(doGenerate).not.toHaveBeenCalled();
    expect(mockAddUsage).not.toHaveBeenCalled();
  });

  it('records calls: 0 and tokens after an allowed operator generate call', async () => {
    const doGenerate = vi.fn().mockResolvedValue({
      usage: { inputTokens: { total: 120 }, outputTokens: { total: 30 } },
    });
    const mw = usageMiddleware('operator');

    await mw.wrapGenerate!({ doGenerate } as never);
    expect(mockClaimOperatorAiCall).toHaveBeenCalledTimes(1);
    expect(mockAddUsage).toHaveBeenCalledWith('operator', 'aiCall', {
      calls: 0,
      inputTokens: 120,
      outputTokens: 30,
    });
  });

  it('skips operator gate and records calls: 1 for a user-owned key', async () => {
    const doGenerate = vi.fn().mockResolvedValue({
      usage: { inputTokens: { total: 40 }, outputTokens: { total: 10 } },
    });
    const mw = usageMiddleware('user_abc');

    await mw.wrapGenerate!({ doGenerate } as never);
    expect(mockClaimOperatorAiCall).not.toHaveBeenCalled();
    expect(mockAddUsage).toHaveBeenCalledWith('user_abc', 'aiCall', {
      calls: 1,
      inputTokens: 40,
      outputTokens: 10,
    });
  });

  it('never throws if recording usage fails', async () => {
    mockAddUsage.mockRejectedValue(new Error('db unavailable'));
    const doGenerate = vi.fn().mockResolvedValue({ usage: { inputTokens: { total: 5 }, outputTokens: { total: 5 } } });
    const mw = usageMiddleware('user_abc');

    await expect(mw.wrapGenerate!({ doGenerate } as never)).resolves.toBeDefined();
  });

  it('records tokens on the finish part of a streamed response and forwards all parts', async () => {
    const parts = [
      { type: 'text-delta', delta: 'hi' },
      { type: 'finish', usage: { inputTokens: { total: 20 }, outputTokens: { total: 8 } } },
    ];
    const source = new ReadableStream({
      start(controller) {
        for (const p of parts) controller.enqueue(p);
        controller.close();
      },
    });
    const doStream = vi.fn().mockResolvedValue({ stream: source });
    const mw = usageMiddleware('user_stream');

    const res = await mw.wrapStream!({ doStream } as never);
    const reader = res.stream.getReader();
    const out: unknown[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      out.push(value);
    }

    expect(out).toEqual(parts);
    expect(mockAddUsage).toHaveBeenCalledWith('user_stream', 'aiCall', {
      calls: 1,
      inputTokens: 20,
      outputTokens: 8,
    });
  });

  const wrap = async (owner: string, source: ReadableStream) => {
    const mw = usageMiddleware(owner);
    const res = await mw.wrapStream!({ doStream: vi.fn().mockResolvedValue({ stream: source }) } as never);
    return res.stream.getReader();
  };
  const drain = async (reader: ReadableStreamDefaultReader<unknown>) => {
    while (!(await reader.read()).done);
  };
  const countedOnce = { calls: 1, inputTokens: 0, outputTokens: 0 };

  it('counts a streamed call that ends without a finish part', async () => {
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'error', error: 'provider failed' });
        controller.close();
      },
    });

    await drain(await wrap('user_abc', source));
    expect(mockAddUsage).toHaveBeenCalledTimes(1);
    expect(mockAddUsage).toHaveBeenCalledWith('user_abc', 'aiCall', countedOnce);
  });

  it('counts a streamed call that breaks part way, and still passes the failure on', async () => {
    const source = new ReadableStream({
      pull(controller) {
        controller.error(new Error('connection reset'));
      },
    });

    await expect(drain(await wrap('user_abc', source))).rejects.toThrow('connection reset');
    expect(mockAddUsage).toHaveBeenCalledTimes(1);
    expect(mockAddUsage).toHaveBeenCalledWith('user_abc', 'aiCall', countedOnce);
  });

  it('counts a streamed call the reader gave up on, and cancels the provider stream', async () => {
    const cancelled = vi.fn();
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'text-delta', delta: 'hi' });
      },
      cancel: cancelled,
    });
    const reader = await wrap('user_abc', source);

    await reader.read();
    await reader.cancel('stopped');
    expect(cancelled).toHaveBeenCalledWith('stopped');
    expect(mockAddUsage).toHaveBeenCalledTimes(1);
    expect(mockAddUsage).toHaveBeenCalledWith('user_abc', 'aiCall', countedOnce);
  });
});
