import { describe, expect, it } from 'vitest';
import { nextIndex } from './roving';

describe('nextIndex', () => {
  it('moves along the orientation and wraps', () => {
    expect(nextIndex('ArrowRight', 0, 3, 'horizontal')).toBe(1);
    expect(nextIndex('ArrowRight', 2, 3, 'horizontal')).toBe(0);
    expect(nextIndex('ArrowLeft', 0, 3, 'horizontal')).toBe(2);
    expect(nextIndex('ArrowDown', 2, 3, 'vertical')).toBe(0);
    expect(nextIndex('ArrowUp', 0, 3, 'vertical')).toBe(2);
  });

  it('jumps to the ends with Home and End', () => {
    expect(nextIndex('Home', 2, 4, 'horizontal')).toBe(0);
    expect(nextIndex('End', 0, 4, 'vertical')).toBe(3);
  });

  it('takes both axes for a radio group', () => {
    expect(nextIndex('ArrowDown', 0, 3, 'both')).toBe(1);
    expect(nextIndex('ArrowLeft', 0, 3, 'both')).toBe(2);
  });

  it('ignores other keys and the other axis', () => {
    expect(nextIndex('ArrowDown', 0, 3, 'horizontal')).toBeNull();
    expect(nextIndex('ArrowRight', 0, 3, 'vertical')).toBeNull();
    expect(nextIndex('Enter', 0, 3, 'both')).toBeNull();
  });

  it('starts from an end when nothing is current', () => {
    expect(nextIndex('ArrowDown', -1, 3, 'vertical')).toBe(0);
    expect(nextIndex('ArrowUp', -1, 3, 'vertical')).toBe(2);
  });

  it('has nowhere to go in an empty list', () => {
    expect(nextIndex('Home', -1, 0, 'vertical')).toBeNull();
  });
});
