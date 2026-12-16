import { describe, expect, it } from 'vitest';
import { IPO_BRIEF_SYSTEM, IPO_BRIEF_SYSTEM_UNRESTRICTED } from './prompts';

describe('IPO brief prompt (#573)', () => {
  it.each([IPO_BRIEF_SYSTEM, IPO_BRIEF_SYSTEM_UNRESTRICTED])('keeps live figures out of the saved text', (system) => {
    expect(system).toContain('do not write any grey-market, subscription or allotment-odds number');
  });
});
