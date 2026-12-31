import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { logEvent, mayRecordStatus, isHosted } = vi.hoisted(() => ({ logEvent: vi.fn(), mayRecordStatus: vi.fn(), isHosted: vi.fn() }));
vi.mock('./eventLog', () => ({ logEvent }));
vi.mock('./uptimeStore', () => ({ mayRecordStatus }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted }));

import { logPublicRunEvent, type PublicRunSource } from './runHistory';

const log = (source: PublicRunSource) => logPublicRunEvent({ source, level: 'error', message: 'failed' } as Parameters<typeof logPublicRunEvent>[0]);

describe('logPublicRunEvent in development (#998)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NODE_ENV', 'development');
    isHosted.mockReturnValue(false);
    // an `own` writer may record unless the database belongs to the hosted site
    mayRecordStatus.mockImplementation(async (writer) => writer === 'own');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(['cron:evaluate-alerts', 'cron:index-corpus'] as const)('records a self-hosted %s run', async (source) => {
    await log(source);
    expect(logEvent).toHaveBeenCalledOnce();
  });

  it('records nothing in a database the hosted site writes', async () => {
    mayRecordStatus.mockResolvedValue(false);
    await log('cron:evaluate-alerts');
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('records nothing from a local copy in hosted mode', async () => {
    isHosted.mockReturnValue(true);
    await log('cron:index-corpus');
    expect(logEvent).not.toHaveBeenCalled();
  });
});
