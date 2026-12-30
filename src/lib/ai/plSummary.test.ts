import { describe, expect, it } from 'vitest';

import { summariseProfitAndLoss } from './plSummary';

const row = (period_end: string, value: string, period_type = 'annual', label = 'Sales') => ({ label, period_end, value, period_type });

describe('summariseProfitAndLoss', () => {
  it('gives the two newest periods of each headline label', () => {
    expect(summariseProfitAndLoss([row('2024-03-31', '10'), row('2026-03-31', '30'), row('2025-03-31', '20')])).toEqual([
      { label: 'Sales', latest: '30', prior: '20' },
    ]);
  });

  it('never compares a period that was not twelve months (#946)', () => {
    expect(summariseProfitAndLoss([row('2025-03-31', '20'), row('2024-03-31', '25', 'irregular'), row('2022-12-31', '18')])).toEqual([
      { label: 'Sales', latest: '20', prior: '18' },
    ]);
  });

  it('leaves out a filing quarter that ends on the year end (#965)', () => {
    expect(summariseProfitAndLoss([row('2026-03-31', '250', 'quarterly'), row('2026-03-31', '1000'), row('2025-03-31', '900')])).toEqual([
      { label: 'Sales', latest: '1000', prior: '900' },
    ]);
  });
});
