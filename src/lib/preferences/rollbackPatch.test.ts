import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, applyPatch } from './schema';
import { rollbackPatch } from './rollbackPatch';

describe('rollbackPatch', () => {
  it('restores only the fields the patch touched, so a later change is kept', () => {
    const before = DEFAULT_PREFERENCES;
    const patchA = { chat: { sendOnEnter: !before.chat.sendOnEnter } };
    const undoA = rollbackPatch(before, patchA);
    const afterAandB = applyPatch(applyPatch(before, patchA), { display: { hideValuesByDefault: !before.display.hideValuesByDefault } });
    const rolled = applyPatch(afterAandB, undoA);
    expect(rolled.chat.sendOnEnter).toBe(before.chat.sendOnEnter);
    expect(rolled.display.hideValuesByDefault).toBe(!before.display.hideValuesByDefault);
  });

  it('is empty for an empty patch', () => {
    expect(rollbackPatch(DEFAULT_PREFERENCES, {})).toEqual({});
  });
});
