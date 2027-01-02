import { describe, expect, it } from 'vitest';
import { formatMetric, legendFor, toneFor } from './scale';

describe('toneFor', () => {
  it('diverges around zero, wider for longer periods', () => {
    expect([toneFor('changeD', 3), toneFor('changeD', 1), toneFor('changeD', 0), toneFor('changeD', -0.3), toneFor('changeD', -5)]).toEqual(['pos3', 'pos2', 'flat', 'neg1', 'neg3']);
    expect(toneFor('perfY', 3)).toBe('pos1');
  });

  it('uses a one-way scale for volume and range', () => {
    expect([toneFor('relVolume', 0.5), toneFor('relVolume', 3)]).toEqual(['heat0', 'heat3']);
  });

  it('marks a missing figure as missing', () => {
    expect(toneFor('changeD', null)).toBe('none');
    expect(formatMetric('changeD', null)).toBe('—');
  });

  it('signs moves and marks relative volume as a multiple', () => {
    expect([formatMetric('perfW', 1.234), formatMetric('relVolume', 1.5), formatMetric('volatilityD', 2)]).toEqual(['+1.23%', '1.50×', '2.00%']);
  });

  it('never shows a signed zero', () => {
    expect(formatMetric('changeD', -0.001)).toBe('0.00%');
  });

  it('explains the scale in order', () => {
    expect(legendFor('changeD').map((l) => l.tone)).toEqual(['neg3', 'neg2', 'neg1', 'flat', 'pos1', 'pos2', 'pos3']);
    expect(legendFor('relVolume')).toHaveLength(4);
  });
});
