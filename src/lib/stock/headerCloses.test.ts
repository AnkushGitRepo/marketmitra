import { describe, expect, it } from 'vitest';
import { headerCloses } from './headerCloses';

const stored = [{ close: '105' }, { close: '100' }];

describe('headerCloses', () => {
  it('uses the live price with its own previous close', () => {
    expect(headerCloses({ price: '110', prev_close: '105' }, stored)).toEqual({ latestClose: '110', previousClose: '105' });
  });
  it('gives no previous close for a live price without one, rather than guessing a stored bar', () => {
    expect(headerCloses({ price: '110', prev_close: null }, stored)).toEqual({ latestClose: '110', previousClose: null });
  });
  it('uses the two newest stored closes when there is no live price, never mixing in a live previous close', () => {
    expect(headerCloses(null, stored)).toEqual({ latestClose: '105', previousClose: '100' });
    expect(headerCloses({ price: null, prev_close: '105' }, stored)).toEqual({ latestClose: '105', previousClose: '100' });
  });
  it('is empty with nothing at all', () => {
    expect(headerCloses(null, [])).toEqual({ latestClose: null, previousClose: null });
  });
});
