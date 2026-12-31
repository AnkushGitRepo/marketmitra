import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- mocks shared by the "enabled" suite ---
const limitFn = vi.fn();
class FakeRatelimit {
  static slidingWindow = vi.fn((n: number, w: string) => ({ n, w }));
  limit = limitFn;
}
vi.mock('@upstash/ratelimit', () => ({ Ratelimit: FakeRatelimit }));
vi.mock('@upstash/redis', () => ({ Redis: class {} }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: vi.fn(async () => null) }));
const logEvent = vi.fn<(event: unknown) => Promise<void>>(async () => {});
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));

const req = (headers: Record<string, string> = {}) =>
  new Request('https://x.test/api/holdings', { headers });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  limitFn.mockReset();
});

describe('rateLimit — disabled (no Upstash env)', () => {
  beforeEach(() => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  });

  it('rateLimitEnabled is false and checkRateLimit passes everything', async () => {
    const rl = await import('./rateLimit');
    expect(rl.rateLimitEnabled).toBe(false);
    const r = await rl.checkRateLimit(req(), 'default');
    expect(r.ok).toBe(true);
    expect(limitFn).not.toHaveBeenCalled();
  });

  it('withRateLimit calls the handler unchanged', async () => {
    const rl = await import('./rateLimit');
    const inner = vi.fn(async () => new Response('ok'));
    const wrapped = rl.withRateLimit(inner, 'mcp');
    const res = await wrapped(req());
    expect(inner).toHaveBeenCalledOnce();
    expect(await res.text()).toBe('ok');
    expect(res.headers.get('RateLimit-Limit')).toBeNull();
  });
});

describe('rateLimit — enabled', () => {
  beforeEach(() => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://fake.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok');
  });

  const ok = () => limitFn.mockResolvedValue({ success: true, limit: 30, remaining: 29, reset: Date.now() + 60_000 });

  it('off Vercel, keys anonymous callers by the last x-forwarded-for hop, which the nearest proxy wrote', async () => {
    ok();
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req({ 'x-forwarded-for': '6.6.6.6, 9.9.9.9' }), 'default', { userId: null });
    expect(limitFn).toHaveBeenCalledWith('ip:9.9.9.9');
  });

  it('off Vercel, ignores x-real-ip and x-vercel-forwarded-for, which the caller could send', async () => {
    ok();
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req({ 'x-real-ip': '1.1.1.1', 'x-vercel-forwarded-for': '2.2.2.2' }), 'default', { userId: null });
    expect(limitFn).toHaveBeenCalledWith('ip:unknown-ip');
  });

  it('on Vercel, trusts the edge-written x-vercel-forwarded-for, then x-real-ip', async () => {
    vi.stubEnv('VERCEL', '1');
    ok();
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req({ 'x-vercel-forwarded-for': '2.2.2.2', 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '6.6.6.6' }), 'default', { userId: null });
    expect(limitFn).toHaveBeenLastCalledWith('ip:2.2.2.2');
    await rl.checkRateLimit(req({ 'x-real-ip': '1.1.1.1' }), 'default', { userId: null });
    expect(limitFn).toHaveBeenLastCalledWith('ip:1.1.1.1');
  });

  it.each([
    ['2001:db8:1:2:aaaa:bbbb:cccc:dddd', 'ip:2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::1', 'ip:2001:db8:1:2::/64'],
    ['2001:db8::1', 'ip:2001:db8:0:0::/64'],
    ['::ffff:9.9.9.9', 'ip:9.9.9.9'],
    ['not:an:address', 'ip:not:an:address'],
  ])('keys an IPv6 caller by its /64, which one machine cannot leave (%s)', async (ip, key) => {
    ok();
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req({ 'x-forwarded-for': ip }), 'default', { userId: null });
    expect(limitFn).toHaveBeenCalledWith(key);
  });

  it('keys signed-in callers by user id and uses the authed budget', async () => {
    limitFn.mockResolvedValue({ success: true, limit: 120, remaining: 119, reset: Date.now() + 60_000 });
    const rl = await import('./rateLimit');
    const r = await rl.checkRateLimit(req(), 'default', { userId: 'user_123' });
    expect(limitFn).toHaveBeenCalledWith('u:user_123');
    expect(r.limit).toBe(120);
  });

  it('withRateLimit returns a 429 with Retry-After when the budget is spent', async () => {
    const reset = Date.now() + 42_000;
    limitFn.mockResolvedValue({ success: false, limit: 15, remaining: 0, reset });
    const rl = await import('./rateLimit');
    const inner = vi.fn(async () => new Response('should not run'));
    const res = await rl.withRateLimit(inner, 'ai')(req(), undefined);
    expect(inner).not.toHaveBeenCalled();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, data: null });
  });

  it('withRateLimit adds RateLimit-* headers to a successful response', async () => {
    limitFn.mockResolvedValue({ success: true, limit: 60, remaining: 41, reset: Date.now() + 30_000 });
    const rl = await import('./rateLimit');
    const res = await rl.withRateLimit(async () => new Response('ok'), 'mcp')(req());
    expect(res.headers.get('RateLimit-Limit')).toBe('60');
    expect(res.headers.get('RateLimit-Remaining')).toBe('41');
  });

  it('fails open when the limiter throws', async () => {
    limitFn.mockRejectedValue(new Error('upstash down'));
    const rl = await import('./rateLimit');
    const r = await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    expect(r.ok).toBe(true);
  });

  it('says so once, in the System log, when the limiter store fails, so "limiting is off" is not silent', async () => {
    limitFn.mockRejectedValue(new Error('upstash down'));
    logEvent.mockClear();
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    await vi.waitFor(() => expect(logEvent).toHaveBeenCalledTimes(1));
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', source: 'rate-limit' }));
  });

  it('passes the request and says so when the store does not answer in time, which the library reports as a success', async () => {
    limitFn.mockResolvedValue({ success: true, limit: 0, remaining: 0, reset: 0, reason: 'timeout' });
    logEvent.mockClear();
    const rl = await import('./rateLimit');
    const r = await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    expect(r.ok).toBe(true);
    expect(rl.rateLimitHeaders(r)).toEqual({});
    await vi.waitFor(() => expect(logEvent).toHaveBeenCalledTimes(1));
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', source: 'rate-limit' }));
  });

  it('logs a new outage after a recovery, but at most one entry per 10 minutes', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const rl = await import('./rateLimit');
    logEvent.mockClear();
    const flip = async () => {
      limitFn.mockRejectedValueOnce(new Error('down'));
      await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
      limitFn.mockResolvedValueOnce({ success: true, limit: 120, remaining: 119, reset: 0 });
      await rl.checkRateLimit(req(), 'default', { userId: 'u1' });
    };
    await flip();
    await flip();
    clock.mockReturnValue(1_000_000 + 10 * 60_000 - 1);
    await flip();
    await vi.waitFor(() => expect(logEvent).toHaveBeenCalledTimes(1));
    clock.mockReturnValue(1_000_000 + 10 * 60_000);
    await flip();
    await vi.waitFor(() => expect(logEvent).toHaveBeenCalledTimes(2));
    clock.mockRestore();
  });
});

describe('rateLimit — browser error reports', () => {
  it('allows one signed-in caller only a few an hour, so one person cannot fill the log', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://fake.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok');
    limitFn.mockResolvedValue({ success: true, limit: 5, remaining: 4, reset: 0 });
    const rl = await import('./rateLimit');
    await rl.checkRateLimit(req(), 'clientError', { userId: 'user_a' });
    expect(FakeRatelimit.slidingWindow).toHaveBeenLastCalledWith(5, '60 m');
  });
});
