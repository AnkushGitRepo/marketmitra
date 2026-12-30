import { describe, expect, it } from 'vitest';
import { reviewHeadline } from './reviewMessage';

describe('reviewHeadline', () => {
  it('does not report a clean result when nothing was evaluated', () => {
    expect(reviewHeadline({ evaluated: 0, fired: [] })).toBe('No kill criterion was evaluated this time.');
  });
  it('says how many were evaluated when none fired', () => {
    expect(reviewHeadline({ evaluated: 3, fired: [] })).toBe('3 evaluated; none has fired.');
  });
  it('lists what fired', () => {
    const fired = [{ symbol: 'ABC', description: 'Pledge above 10%' }];
    expect(reviewHeadline({ evaluated: 2, fired })).toBe('Fired: ABC — Pledge above 10%.');
  });
});
