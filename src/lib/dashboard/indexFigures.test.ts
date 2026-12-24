import { describe, expect, it } from 'vitest';
import { indexFigures } from './indexFigures';
import { buildSparkline } from './chartMath';

const row = (value: string, change: string, change_pct: string) => ({ name: 'NIFTY 50', value, change, change_pct, spark: [1, 2, 3] });

describe('indexFigures', () => {
  it('formats a normal row with its direction', () => {
    const f = indexFigures(row('22000.5', '120', '0.55'));
    expect(f).toMatchObject({ value: '22,000.50', change: '+120.00', changePct: '+0.55%', tone: 'up' });
  });

  it('uses a real minus for a fall', () => {
    const f = indexFigures(row('22000', '-120.5', '-0.54'));
    expect(f).toMatchObject({ change: '−120.50', changePct: '−0.54%', tone: 'down' });
  });

  it('shows missing or unreadable numbers as unavailable, never zero or NaN', () => {
    expect(indexFigures(row('', '', ''))).toMatchObject({ value: null, change: null, changePct: null, tone: 'flat' });
    expect(indexFigures(row('22000', 'abc', 'NaN'))).toMatchObject({ value: '22,000.00', change: null, tone: 'flat' });
  });
});

describe('buildSparkline', () => {
  it('is empty when there are fewer than two points, instead of NaN path data', () => {
    expect(buildSparkline([])).toBe('');
    expect(buildSparkline([5])).toBe('');
  });
});
