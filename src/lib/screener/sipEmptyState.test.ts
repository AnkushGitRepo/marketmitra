import { describe, expect, it } from 'vitest';
import { sipNoMatchMessage } from './sipEmptyState';

const base = { hosted: false, narrowed: false, qualityFloor: true };
const SCRIPT = 'scripts/refresh_stock_sips.py';

describe('sipNoMatchMessage', () => {
  it.each([true, false])('never shows the script to hosted users (quality floor %s)', (qualityFloor) => {
    for (const narrowed of [true, false]) {
      expect(sipNoMatchMessage({ hosted: true, narrowed, qualityFloor })).not.toContain(SCRIPT);
    }
  });

  it('only says nothing matches for a filtered result on a local install', () => {
    expect(sipNoMatchMessage({ ...base, narrowed: true })).not.toContain(SCRIPT);
  });

  it('tells a local install how to fill the figures when no filter is set', () => {
    expect(sipNoMatchMessage(base)).toContain(SCRIPT);
  });

  it('suggests turning off the quality floor only while it is on', () => {
    expect(sipNoMatchMessage(base)).toContain('turning off the quality floor');
    expect(sipNoMatchMessage({ ...base, qualityFloor: false })).not.toContain('quality floor');
  });
});
