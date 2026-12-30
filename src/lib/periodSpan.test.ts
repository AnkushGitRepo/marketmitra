import { describe, expect, it } from 'vitest';
import { spansYears } from './periodSpan';

describe('spansYears', () => {
  it('is true only for the same month exactly that many years later', () => {
    expect(spansYears('2022-03-31', '2025-03-31', 3)).toBe(true);
    expect(spansYears('2024-02-29', '2025-02-28', 1)).toBe(true);
    expect(spansYears('2022-06-30', '2025-03-31', 3)).toBe(false);
    expect(spansYears('2021-03-31', '2025-03-31', 3)).toBe(false);
  });
});
