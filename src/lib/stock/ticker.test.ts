import { describe, expect, it } from 'vitest';
import { parseTicker } from './ticker';

describe('parseTicker', () => {
  it('upper-cases and accepts real symbols', () => {
    expect(parseTicker('tcs')).toBe('TCS');
    expect(parseTicker(' m&m ')).toBe('M&M');
    expect(parseTicker('bajaj-auto')).toBe('BAJAJ-AUTO');
  });

  it('rejects anything that could change an upstream path or is out of range', () => {
    for (const bad of ['', '../companies/master', 'a/b', 'x?y=1', 'x#z', 'a%2Fb', 'A'.repeat(21), 'tcs ns']) {
      expect(parseTicker(bad)).toBeNull();
    }
  });
});
