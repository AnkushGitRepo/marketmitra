import { describe, expect, it } from 'vitest';
import { memoryChipOf } from './chip';

const done = (type: string, output: unknown) => ({ type, state: 'output-available', output });

describe('memoryChipOf', () => {
  it('offers Undo only for a memory that was newly added (#753)', () => {
    expect(memoryChipOf(done('tool-remember', { saved: true, updated: false, id: 'm1', text: 't' }))).toEqual({ action: 'remembered', id: 'm1', text: 't' });
    // Undo deletes, so it must not be offered where that would remove a memory that existed before.
    expect(memoryChipOf(done('tool-remember', { saved: true, updated: true, id: 'm1', text: 't' }))).toEqual({ action: 'updated', id: 'm1', text: 't' });
  });

  it('shows a forget, and nothing for a refused or unfinished call', () => {
    expect(memoryChipOf(done('tool-forget', { forgotten: true, id: 'm1', text: 't' }))).toEqual({ action: 'forgot', id: 'm1', text: 't' });
    expect(memoryChipOf(done('tool-remember', { saved: false, reason: 'no' }))).toBeNull();
    expect(memoryChipOf({ type: 'tool-remember', state: 'input-available' })).toBeNull();
  });
});
