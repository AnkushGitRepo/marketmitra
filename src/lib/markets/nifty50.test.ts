import { describe, expect, it } from 'vitest';
import { NIFTY50_SYMBOLS } from './marketPulse';

describe('NIFTY50_SYMBOLS', () => {
  it('holds fifty different companies', () => {
    expect(NIFTY50_SYMBOLS).toHaveLength(50);
    expect(new Set(NIFTY50_SYMBOLS).size).toBe(50);
  });

  it('follows the September 2026 review: BSE in, Wipro out', () => {
    expect(NIFTY50_SYMBOLS).toContain('BSE');
    expect(NIFTY50_SYMBOLS).toContain('TMPV');
    expect(NIFTY50_SYMBOLS).not.toContain('WIPRO');
  });
});
