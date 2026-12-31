import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockScheduledJobsStopped = vi.fn<() => Promise<boolean>>();
const mockAddUsage = vi.fn();
const mockLogEvent = vi.fn();

vi.mock('./gate', () => ({
  scheduledJobsStopped: () => mockScheduledJobsStopped(),
}));

vi.mock('./ledger', () => ({
  OPERATOR: 'operator',
  addUsage: (...args: unknown[]) => mockAddUsage(...args),
}));

vi.mock('@/lib/system/eventLog', () => ({
  logEvent: (entry: unknown) => mockLogEvent(entry),
}));

vi.mock('@/lib/mongodb', () => ({ getDb: async () => ({ collection: () => ({ findOne: async () => null }) }) }));

import { pausedJob } from './pausedJob';

describe('pausedJob', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScheduledJobsStopped.mockResolvedValue(false);
    mockAddUsage.mockResolvedValue(undefined);
    mockLogEvent.mockResolvedValue(undefined);
  });

  it('returns null and counts one jobRun when jobs are allowed', async () => {
    const res = await pausedJob('cron:evaluate-alerts');
    expect(res).toBeNull();
    expect(mockAddUsage).toHaveBeenCalledWith('operator', 'jobRun', { calls: 1 });
    expect(mockLogEvent).not.toHaveBeenCalled();
  });

  it('still returns null if counting usage throws', async () => {
    mockAddUsage.mockRejectedValue(new Error('mongo down'));
    const res = await pausedJob('cron:evaluate-alerts');
    expect(res).toBeNull();
  });

  it('logs a warning and returns a skipped response when the kill switch is on', async () => {
    mockScheduledJobsStopped.mockResolvedValue(true);
    const res = await pausedJob('cron:index-corpus');
    expect(res).not.toBeNull();
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({
      success: true,
      data: { skipped: 'Scheduled jobs are stopped by their kill switch.' },
    });
    expect(mockAddUsage).not.toHaveBeenCalled();
    expect(mockLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'warn', source: 'cron:index-corpus' })
    );
  });

  it('keeps a skipped run of a publicly listed job out of the history from a local build (#998)', async () => {
    mockScheduledJobsStopped.mockResolvedValue(true);
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
    vi.stubEnv('VERCEL_ENV', undefined);
    expect((await pausedJob('cron:evaluate-alerts'))?.status).toBe(200);
    expect(mockLogEvent).not.toHaveBeenCalled();

    // Other jobs are not in the public history, so the operator still sees them.
    await pausedJob('cron:send-digest');
    expect(mockLogEvent).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });
});
