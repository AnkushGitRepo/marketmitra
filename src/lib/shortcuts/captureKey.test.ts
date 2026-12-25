import { describe, expect, it } from 'vitest';
import { captureAction } from './captureKey';

describe('captureAction', () => {
  it('stops listening on Tab so focus can move on', () => {
    expect(captureAction('Tab', false)).toBe('leave');
    expect(captureAction('Tab', true)).toBe('leave');
  });

  it('lets Enter and Space press a focused button', () => {
    expect(captureAction('Enter', true)).toBe('pass');
    expect(captureAction(' ', true)).toBe('pass');
  });

  it('ignores lone modifiers and cancels on Escape', () => {
    expect(captureAction('Shift', false)).toBe('pass');
    expect(captureAction('Escape', true)).toBe('cancel');
  });

  it('takes any other key as the new binding', () => {
    expect(captureAction('k', true)).toBe('bind');
    expect(captureAction('Enter', false)).toBe('bind');
  });
});
