import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONTROLS, mergeControls } from './controls';

const getControls = vi.fn();
const claimCall = vi.fn();
const addUsage = vi.fn();
vi.mock('./controls', async (original) => ({ ...(await original<typeof import('./controls')>()), getControls: () => getControls() }));
vi.mock('./ledger', async (original) => ({
  ...(await original<typeof import('./ledger')>()),
  claimCall: (...a: unknown[]) => claimCall(...a),
  addUsage: (...a: unknown[]) => addUsage(...a),
}));

const { claimEmail, claimOperatorAiCall, scheduledJobsStopped } = await import('./gate');
const { usageMiddleware } = await import('./meter');

const stopped = (name: 'operatorAi' | 'emails' | 'scheduledJobs') => mergeControls(DEFAULT_CONTROLS, { stopped: { [name]: true } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getControls.mockResolvedValue(DEFAULT_CONTROLS);
  claimCall.mockResolvedValue(true);
});

describe('spend gates', () => {
  it('lets everything run by default', async () => {
    expect(await claimOperatorAiCall()).toEqual({ ok: true });
    expect(await claimEmail()).toEqual({ ok: true });
    expect(await scheduledJobsStopped()).toBe(false);
  });

  it('obeys each switch without counting', async () => {
    getControls.mockResolvedValue(stopped('operatorAi'));
    expect((await claimOperatorAiCall()).ok).toBe(false);
    getControls.mockResolvedValue(stopped('emails'));
    expect((await claimEmail()).ok).toBe(false);
    getControls.mockResolvedValue(stopped('scheduledJobs'));
    expect(await scheduledJobsStopped()).toBe(true);
    expect(claimCall).not.toHaveBeenCalled();
  });

  it('refuses at the daily limit', async () => {
    claimCall.mockResolvedValue(false);
    expect((await claimOperatorAiCall()).ok).toBe(false);
    expect((await claimEmail()).ok).toBe(false);
  });

  it('keeps operator AI and emails off, and jobs on, when the controls cannot be read (#733)', async () => {
    getControls.mockRejectedValue(new Error('down'));
    expect((await claimOperatorAiCall()).ok).toBe(false);
    expect((await claimEmail()).ok).toBe(false);
    expect(await scheduledJobsStopped()).toBe(false);
  });

  it('keeps emails off when usage cannot be counted (#733)', async () => {
    claimCall.mockRejectedValue(new Error('db down'));
    expect((await claimEmail()).ok).toBe(false);
  });
});

describe('usageMiddleware', () => {
  const usage = { inputTokens: { total: 10 }, outputTokens: { total: 4 } };
  const run = (owner: string, doGenerate: () => Promise<unknown>) =>
    (usageMiddleware(owner).wrapGenerate as unknown as (o: { doGenerate: typeof doGenerate }) => Promise<unknown>)({ doGenerate });

  it('counts a user call with its tokens', async () => {
    await run('user_1', async () => ({ usage }));
    expect(addUsage).toHaveBeenCalledWith('user_1', 'aiCall', { calls: 1, inputTokens: 10, outputTokens: 4 });
    expect(claimCall).not.toHaveBeenCalled();
  });

  it('never calls the provider when the operator switch is on', async () => {
    getControls.mockResolvedValue(stopped('operatorAi'));
    const doGenerate = vi.fn();
    await expect(run('operator', doGenerate)).rejects.toThrow('kill switch');
    expect(doGenerate).not.toHaveBeenCalled();
  });
});
