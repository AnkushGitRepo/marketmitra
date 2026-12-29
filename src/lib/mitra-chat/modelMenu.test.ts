import { describe, expect, it } from 'vitest';
import { modelMenuNotice } from './modelMenu';

describe('modelMenuNotice', () => {
  it('does not ask for a key when the models could not be loaded (#753)', () => {
    expect(modelMenuNotice(0, true)).toContain('Could not load');
    expect(modelMenuNotice(0, true)).not.toContain('AI key');
  });

  it('asks for a key only when the list loaded and is empty', () => {
    expect(modelMenuNotice(0, false)).toContain('Add an AI key');
    expect(modelMenuNotice(2, false)).toBeNull();
  });
});
