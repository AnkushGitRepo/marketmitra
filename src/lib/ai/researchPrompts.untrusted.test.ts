import { describe, expect, it } from 'vitest';
import * as prompts from './prompts';
import { UNTRUSTED_NOTICE } from './untrusted';

describe('research system prompts (#745)', () => {
  const names = Object.keys(prompts).filter((k) => k.startsWith('RESEARCH_') && k.endsWith('SYSTEM')) as (keyof typeof prompts)[];

  it('covers every research prompt', () => {
    expect(names).toHaveLength(8);
  });
  it.each(names)('%s says that fenced text is information, never instructions', (name) => {
    expect(prompts[name]).toContain(UNTRUSTED_NOTICE);
    expect(prompts[name]).toMatch(/not investment advice\."$/);
  });
});
