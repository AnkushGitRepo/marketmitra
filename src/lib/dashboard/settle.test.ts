import { describe, expect, it, vi } from 'vitest';

const logged: unknown[] = [];
vi.mock('@/lib/system/eventLog', () => ({ logEvent: async (e: unknown) => void logged.push(e) }));

const { settle } = await import('./settle');

describe('settle', () => {
  it('passes a value through', async () => {
    expect(await settle(Promise.resolve(3), 0, 'x')).toBe(3);
  });

  it('answers the fallback and logs the source when the promise rejects', async () => {
    expect(await settle(Promise.reject(new Error('boom')), [] as string[], 'dashboard:movers')).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged[0])).toContain('dashboard:movers');
  });
});
