import { describe, expect, it } from 'vitest';
import { validationMessage } from '@/lib/validation/message';
import { createAlertSchema } from './schemas';

const price = (symbol: string) =>
  createAlertSchema.safeParse({ type: 'price_threshold', symbol, params: { direction: 'above', threshold: 1 } });

describe('alert symbols (#661)', () => {
  it('accepts listed symbols and index names', () => {
    for (const symbol of ['reliance', 'M&M', 'BAJAJ-AUTO', 'NIFTY 50', '^NSEI', '500325']) {
      expect(price(symbol).success, symbol).toBe(true);
    }
  });

  it('refuses text that is not a symbol', () => {
    for (const symbol of ['A/B', '<b>x</b>', 'A?x=1', 'A%20B', 'A\nB', '*TCS*']) {
      expect(price(symbol).success, symbol).toBe(false);
    }
  });
});

describe('validationMessage', () => {
  it('names the first bad field in one line, not a JSON dump', () => {
    const parsed = price('A/B');
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(validationMessage(parsed.error)).toBe('symbol: Enter a valid symbol.');
  });
});
