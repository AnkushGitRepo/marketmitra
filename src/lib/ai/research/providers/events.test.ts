import { describe, expect, it } from 'vitest';
import { providerEventLevel, providerEventMessage } from './events';

describe('provider events', () => {
  it('reports only what needs a human', () => {
    expect(providerEventLevel('bad_key')).toBe('error');
    for (const o of ['exhausted', 'rate_limited', 'soft_cap'] as const) expect(providerEventLevel(o)).toBe('warn');
    for (const o of ['resting', 'empty', 'transient', 'blocked', 'user_cap', 'deadline', 'ok'] as const) expect(providerEventLevel(o)).toBeNull();
  });
  it('names the provider and the outcome and nothing else', () => {
    expect(providerEventMessage('tavily', 'exhausted')).toBe('tavily is out of credits; resting it and using the next service');
    expect(providerEventMessage('tinyfish', 'bad_key')).toContain('refused our API key');
  });
});
