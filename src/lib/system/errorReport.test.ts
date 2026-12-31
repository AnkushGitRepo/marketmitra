import { beforeEach, describe, expect, it, vi } from 'vitest';

const logRepeatedEvent = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const mayRecordStatus = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);
vi.mock('./eventLog', () => ({ logRepeatedEvent }));
vi.mock('./uptimeStore', () => ({ mayRecordStatus }));

const { recordError, resetErrorThrottle, routeFromRoutePath, routePattern, sanitizeErrorMessage } = await import('./errorReport');

beforeEach(() => {
  vi.clearAllMocks();
  resetErrorThrottle();
});

describe('sanitizeErrorMessage', () => {
  it.each([
    ['fetch failed for https://x.test/a?token=abc123', 'x.test'],
    ['no user someone@example.com here', 'someone'],
    ['connect mongodb+srv://u:p@cluster.test/db', 'cluster'],
    ['bad token mm_pat_abcdefghij1234567890', 'mm_pat'],
    ['user user_2abCDefGh is gone', '2abCD'],
    ['E11000 dup key: { email: "a b", qty: 5 }', 'qty'],
    ['Note "my private thoughts" is too long', 'private'],
    ["Holding 'Ankit' not found", 'Ankit'],
    ['balance 12,34,567.50 is negative', '567'],
    ['GET /api/x?symbol=SECRET failed', 'SECRET'],
  ])('removes values from %s', (message, leaked) => {
    expect(sanitizeErrorMessage(message)).not.toContain(leaked);
  });

  it.each([
    ['a quote cut off by the length limit', 'Note "my private thoughts abou', 'private'],
    ['a single quote never closed', "Holding 'Ankit retirement fund", 'retirement'],
    ['an apostrophe inside quotes', "Holding 'Ankit's retirement' not found", 'retirement'],
    ['the name before that apostrophe', "Holding 'Ankit's retirement' not found", 'Ankit'],
    ['a brace never closed', 'E11000 duplicate key error dup key: { email: ankit, pan: ABCDE', 'ankit'],
    ['a quote after a kept property name', "Cannot read properties of undefined (reading 'map') for 'secret stuff", 'secret'],
  ])('removes values from %s', (_, message, leaked) => {
    expect(sanitizeErrorMessage(message)).not.toContain(leaked);
  });

  it.each([
    ['getaddrinfo ENOTFOUND cluster0.ab1cd.mongodb.net', 'ab1cd'],
    ['querySrv ENOTFOUND _mongodb._tcp.cluster0.ab1cd.mongodb.net', 'cluster0'],
    ['getaddrinfo EAI_AGAIN db-internal', 'db-internal'],
    ['timeout reaching ep-cool-name-123.ap-southeast-1.aws.neon.tech:5432', 'cool-name'],
    ['connect ECONNREFUSED 10.20.30.40:27017', '10.20'],
    ['password authentication failed for user neondb_owner', 'neondb'],
    ['role=app_writer may not connect', 'app_writer'],
    ['permission denied for neondb_owner', 'neondb'],
    ['login failed, username: admin7', 'admin7'],
  ])('removes server and database user names from %s', (message, leaked) => {
    expect(sanitizeErrorMessage(message)).not.toContain(leaked);
  });

  it('leaves an apostrophe in ordinary words alone', () => {
    expect(sanitizeErrorMessage("Can't load the page")).toBe("Can't load the page");
  });

  it('keeps what is needed to find the fault', () => {
    expect(sanitizeErrorMessage("Cannot read properties of undefined (reading 'map')")).toBe(
      "Cannot read properties of undefined (reading 'map')"
    );
  });

  it('is bounded', () => {
    expect(sanitizeErrorMessage('x '.repeat(1000)).length).toBeLessThanOrEqual(200);
  });
});

describe('routes', () => {
  it.each([
    ['/stock/TCS?tab=news', '/stock/[ticker]'],
    ['/index/NIFTY%2050', '/index/[name]'],
    ['/funds/119551', '/funds/[id]'],
    ['/funds/compare', '/funds/compare'],
    ['/portfolio/cash', '/portfolio/cash'],
    ['/someone@example.com', '/other'],
    ['/', '/'],
  ])('reduces %s to %s', (path, pattern) => expect(routePattern(path)).toBe(pattern));

  it.each([
    ['/app/(app)/stock/[ticker]/page', '/stock/[ticker]'],
    ['/(app)/portfolio/page', '/portfolio'],
    ['/api/notes/[id]/route', '/api/notes/[id]'],
    ['/page', '/'],
  ])('reads the route file %s as %s', (path, route) => expect(routeFromRoutePath(path)).toBe(route));
});

describe('recordError', () => {
  const report = { source: 'error:server' as const, error: new TypeError('boom for a@b.co'), route: '/portfolio' };

  it('logs one scrubbed error keyed by what it is', async () => {
    await recordError({ ...report, meta: { method: 'GET' } });
    expect(logRepeatedEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'error',
        source: 'error:server',
        message: 'TypeError: boom for [email] (/portfolio)',
        meta: { route: '/portfolio', method: 'GET' },
        key: expect.stringMatching(/^[0-9a-f]{16}$/),
      })
    );
  });

  it('allows far fewer new browser errors than server errors, so one person cannot fill the log', async () => {
    await recordError(report);
    await recordError({ ...report, source: 'error:client' });
    expect(logRepeatedEvent.mock.calls.map(([input]) => (input as { maxPerHour: number }).maxPerHour)).toEqual([40, 10]);
  });

  it('skips an identical error straight away, but not a different one', async () => {
    await recordError(report);
    await recordError(report);
    await recordError({ ...report, route: '/news' });
    expect(logRepeatedEvent).toHaveBeenCalledTimes(2);
  });

  it('writes nothing where this deployment may not write to the log', async () => {
    mayRecordStatus.mockResolvedValueOnce(false);
    await recordError(report);
    expect(logRepeatedEvent).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 'a string', { message: 5 }])('never rejects, even for %s', async (error) => {
    mayRecordStatus.mockRejectedValueOnce(new Error('down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(recordError({ ...report, error })).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
