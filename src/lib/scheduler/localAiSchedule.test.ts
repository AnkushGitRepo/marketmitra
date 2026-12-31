import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADVISOR_REVIEW_EVERY_MS, ALERTS_EVERY_MS, DISPATCH_EVERY_MS, PRICE_REFRESH_EVERY_MS, SWEEP_EVERY_MS, TICK_EVERY_MS } from './localSchedule';

const quietSweep = async (userId: string) => ({
  counts: { initiated: 0, deferred: 0, checked: 0, requeued: 0 },
  failures: [] as string[],
  userId,
});
const sweep = vi.fn(quietSweep);
const dispatch = vi.fn(async (userId: string) => ({ ok: true as const, data: { userId } }));

vi.mock('@/lib/analysts/sweep', () => ({
  runStockAnalystSweep: (userId: string) => sweep(userId),
}));
vi.mock('@/lib/analysts/dispatchJob', () => ({
  runAnalystDispatch: (userId: string) => dispatch(userId),
}));
const advisorEnabled = vi.fn(() => false);
const advisorReview = vi.fn<(userId: string) => Promise<null>>(async () => null);
vi.mock('@/lib/advisor/flag', () => ({ isAdvisorEnabled: () => advisorEnabled() }));
vi.mock('@/lib/advisor/journal/reviewJob', () => ({ runAdvisorReviewJob: (userId: string) => advisorReview(userId) }));
const hosted = vi.fn(() => false);
const evaluateAlerts = vi.fn<(now: Date) => Promise<unknown>>(async () => ({}));
const jobsStopped = vi.fn(async () => false);
const logEvent = vi.fn<(entry: { source: string }) => Promise<void>>(async () => undefined);
const refreshPrices = vi.fn<() => Promise<unknown>>(async () => ({}));
vi.mock('@/lib/portfolio/priceRefreshJob', () => ({ runPriceHistoryRefresh: () => refreshPrices() }));
vi.mock('@/lib/alerts/evaluate', () => ({ evaluateAlerts: (now: Date) => evaluateAlerts(now) }));
vi.mock('@/lib/costs/gate', () => ({ scheduledJobsStopped: () => jobsStopped() }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => hosted() }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent: (entry: { source: string }) => logEvent(entry) }));

/** A Sunday, so the analyst tests never meet the price alert check. */
const MARKET_CLOSED = new Date('2026-12-27T06:00:00Z');
/** Wednesday 10:30 IST. */
const MARKET_OPEN = new Date('2026-12-30T05:00:00Z');

const globalState = globalThis as typeof globalThis & { __mmLocalAiSchedule?: { timer: ReturnType<typeof setInterval> | null } };

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('startLocalAiSchedule', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MARKET_CLOSED);
    hosted.mockReset();
    hosted.mockReturnValue(false);
    evaluateAlerts.mockReset();
    evaluateAlerts.mockResolvedValue({});
    jobsStopped.mockReset();
    jobsStopped.mockResolvedValue(false);
    logEvent.mockClear();
    sweep.mockReset();
    sweep.mockImplementation(quietSweep);
    dispatch.mockClear();
    advisorEnabled.mockReset();
    advisorEnabled.mockReturnValue(false);
    advisorReview.mockClear();
    refreshPrices.mockReset();
    refreshPrices.mockResolvedValue({});
    if (globalState.__mmLocalAiSchedule?.timer) clearInterval(globalState.__mmLocalAiSchedule.timer);
    delete globalState.__mmLocalAiSchedule;
    delete process.env.LOCAL_AI_SCHEDULE;
    delete process.env.NEXT_PHASE;
    process.env.NEXT_RUNTIME = 'nodejs';
  });

  afterEach(() => {
    if (globalState.__mmLocalAiSchedule?.timer) clearInterval(globalState.__mmLocalAiSchedule.timer);
    delete globalState.__mmLocalAiSchedule;
    vi.useRealTimers();
  });

  it('catches up on start and runs a later sweep from the wall clock without a second catch-up', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    startLocalAiSchedule();
    await flush();
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SWEEP_EVERY_MS);
    await flush();
    expect(sweep).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(1);

    // A second start must neither catch up again nor arm a second timer.
    const timer = globalState.__mmLocalAiSchedule?.timer;
    startLocalAiSchedule();
    await flush();
    expect(sweep).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(globalState.__mmLocalAiSchedule?.timer).toBe(timer);

    await vi.advanceTimersByTimeAsync(TICK_EVERY_MS);
    await flush();
    expect(sweep).toHaveBeenCalledTimes(2);

    // A non-hosted process only ever works for the user `local` (ADR 0058).
    for (const [userId] of [...sweep.mock.calls, ...dispatch.mock.calls]) expect(userId).toBe('local');
  });

  it('arms the timer again after it was lost, and the new timer runs the due sweep and dispatch', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    startLocalAiSchedule();
    await flush();
    const lost = globalState.__mmLocalAiSchedule?.timer;
    expect(lost).toBeTruthy();
    if (lost) clearInterval(lost);
    if (globalState.__mmLocalAiSchedule) globalState.__mmLocalAiSchedule.timer = null;

    // Nothing ticks while the timer is gone, however much time passes.
    await vi.advanceTimersByTimeAsync(DISPATCH_EVERY_MS);
    await flush();
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);

    startLocalAiSchedule();
    await flush();
    expect(globalState.__mmLocalAiSchedule?.timer).toBeTruthy();
    expect(sweep).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(TICK_EVERY_MS);
    await flush();
    expect(sweep).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('lets at most two stalled runs overlap while the machine sleeps, and carries on once they finish', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    startLocalAiSchedule();
    await flush();
    expect(sweep).toHaveBeenCalledTimes(1);

    // From here on every sweep stalls, as it does when the laptop goes back to sleep mid-run.
    const result = await quietSweep('local');
    const finishStalled: Array<() => void> = [];
    sweep.mockImplementation(() => new Promise((resolve) => finishStalled.push(() => resolve(result))));

    await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
    await flush();
    // The catch-up plus two stalled runs. Hours of due ticks did not start a third.
    expect(sweep).toHaveBeenCalledTimes(3);
    expect(finishStalled).toHaveLength(2);

    // The machine wakes: both stalled runs finish, and the next due ticks run normally again.
    sweep.mockImplementation(quietSweep);
    finishStalled.forEach((finish) => finish());
    await flush();
    await vi.advanceTimersByTimeAsync(SWEEP_EVERY_MS + TICK_EVERY_MS);
    await flush();
    expect(sweep).toHaveBeenCalledTimes(4);
    expect(dispatch.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('still runs a due dispatch when the sweep throws', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    startLocalAiSchedule();
    await flush();
    expect(dispatch).toHaveBeenCalledTimes(1);

    sweep.mockRejectedValue(new Error('database unavailable'));
    await vi.advanceTimersByTimeAsync(DISPATCH_EVERY_MS);
    await flush();
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  describe('price alert checks (#1046)', () => {
    async function start(at: Date): Promise<() => void> {
      vi.setSystemTime(at);
      const { startLocalAiSchedule } = await import('./localAiSchedule');
      startLocalAiSchedule();
      await vi.advanceTimersByTimeAsync(0);
      return startLocalAiSchedule;
    }

    it('checks on start during market hours, then every ten minutes', async () => {
      const startAgain = await start(MARKET_OPEN);
      expect(evaluateAlerts).toHaveBeenCalledTimes(1);
      expect(evaluateAlerts).toHaveBeenLastCalledWith(MARKET_OPEN);

      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS - TICK_EVERY_MS);
      expect(evaluateAlerts).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(TICK_EVERY_MS);
      expect(evaluateAlerts).toHaveBeenCalledTimes(2);

      startAgain();
      await vi.advanceTimersByTimeAsync(0);
      expect(evaluateAlerts).toHaveBeenCalledTimes(2);
    });

    it('waits for the market to open, and stops after the close', async () => {
      await start(new Date('2026-12-30T03:40:00Z')); // 09:10 IST
      expect(evaluateAlerts).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5 * TICK_EVERY_MS); // 09:15 IST
      expect(evaluateAlerts).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(7 * 60 * 60 * 1000); // 16:15 IST
      const afterClose = evaluateAlerts.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(evaluateAlerts).toHaveBeenCalledTimes(afterClose);
    });

    it('checks even while a slow analyst catch-up is still running', async () => {
      sweep.mockImplementation(() => new Promise(() => undefined));
      await start(MARKET_OPEN);
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).toHaveBeenCalledTimes(2);
    });

    it('does not start a second check while one is still running', async () => {
      evaluateAlerts.mockImplementation(() => new Promise(() => undefined));
      await start(MARKET_OPEN);
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).toHaveBeenCalledTimes(1);
    });

    it('logs a failed check and tries again next time', async () => {
      evaluateAlerts.mockRejectedValueOnce(new Error('database unavailable'));
      await start(MARKET_OPEN);
      expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ source: 'scheduler:local-alerts' }));
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).toHaveBeenCalledTimes(2);
    });

    it('respects the scheduled jobs kill switch', async () => {
      jobsStopped.mockResolvedValue(true);
      await start(MARKET_OPEN);
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).not.toHaveBeenCalled();
    });

    it('never checks on the hosted site', async () => {
      hosted.mockReturnValue(true);
      await start(MARKET_OPEN);
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).not.toHaveBeenCalled();
    });

    it('never checks when LOCAL_AI_SCHEDULE is off', async () => {
      process.env.LOCAL_AI_SCHEDULE = 'off';
      await start(MARKET_OPEN);
      await vi.advanceTimersByTimeAsync(ALERTS_EVERY_MS);
      expect(evaluateAlerts).not.toHaveBeenCalled();
    });
  });

  describe('Advisor thesis review', () => {
    it('runs once on start, again after six hours, and only for the user `local`', async () => {
      advisorEnabled.mockReturnValue(true);
      const { startLocalAiSchedule } = await import('./localAiSchedule');
      startLocalAiSchedule();
      await flush();
      expect(advisorReview).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(ADVISOR_REVIEW_EVERY_MS - TICK_EVERY_MS);
      await flush();
      expect(advisorReview).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(TICK_EVERY_MS);
      await flush();
      expect(advisorReview).toHaveBeenCalledTimes(2);
      for (const [userId] of advisorReview.mock.calls) expect(userId).toBe('local');
    });

    it('never runs when the Advisor is off', async () => {
      const { startLocalAiSchedule } = await import('./localAiSchedule');
      startLocalAiSchedule();
      await vi.advanceTimersByTimeAsync(ADVISOR_REVIEW_EVERY_MS + TICK_EVERY_MS);
      await flush();
      expect(advisorReview).not.toHaveBeenCalled();
    });

    it('still runs on start when the dispatch fails, and does not stop the analyst jobs when it throws', async () => {
      advisorEnabled.mockReturnValue(true);
      dispatch.mockRejectedValueOnce(new Error('dispatch down'));
      advisorReview.mockRejectedValueOnce(new Error('review down'));
      const { startLocalAiSchedule } = await import('./localAiSchedule');
      startLocalAiSchedule();
      await flush();
      expect(advisorReview).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(SWEEP_EVERY_MS);
      await flush();
      expect(sweep).toHaveBeenCalledTimes(2);
    });
  });

  it('refreshes held price history at start and then once a day', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    startLocalAiSchedule();
    await flush();
    expect(refreshPrices).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(PRICE_REFRESH_EVERY_MS - TICK_EVERY_MS);
    expect(refreshPrices).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TICK_EVERY_MS);
    expect(refreshPrices).toHaveBeenCalledTimes(2);
  });

  it('leaves prices alone while scheduled jobs are stopped, and on the hosted site', async () => {
    const { startLocalAiSchedule } = await import('./localAiSchedule');
    jobsStopped.mockResolvedValue(true);
    startLocalAiSchedule();
    await flush();
    hosted.mockReturnValue(true);
    delete globalState.__mmLocalAiSchedule;
    startLocalAiSchedule();
    await flush();
    expect(refreshPrices).not.toHaveBeenCalled();
  });
});
