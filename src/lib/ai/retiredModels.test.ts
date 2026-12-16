import { describe, expect, it } from 'vitest';
import { buildRouterCandidates, classifyModelTier, pickAutoModelForKey } from './modelRouterLogic';
import { currentModelId, PROVIDERS } from './providerCatalog';

const gemini = PROVIDERS.gemini.models.map((m) => m.value);

describe('retired Gemini models', () => {
  it('replaces a saved retired id and leaves others alone', () => {
    expect(currentModelId('gemini', 'gemini-4-argon')).toBe('gemini-4-hydrogen');
    expect(currentModelId('gemini', 'gemini-3.8-flash')).toBe('gemini-3.8-flash');
    expect(currentModelId('openrouter', 'gemini-4-argon')).toBe('gemini-4-argon');
  });

  it('no longer lists Argon, and offers Carbon by hand only', () => {
    expect(gemini).not.toContain('gemini-4-argon');
    expect(gemini).toContain('gemini-4-carbon');
    expect(classifyModelTier('gemini-4-carbon')).toBe('reasoning');
  });

  it.each(['deep_research', 'portfolio_math', 'skill_authoring'] as const)('never picks the paid-only model for %s', (intent) => {
    expect(pickAutoModelForKey({ provider: 'gemini', model: null }, intent)).toBe('gemini-3.1-pro-preview');
    expect(pickAutoModelForKey({ provider: 'gemini', model: 'gemini-4-argon' }, intent)).toBe('gemini-4-hydrogen');
  });

  it('does not class every Gemini id as fast', () => {
    expect(classifyModelTier('gemini-4-hydrogen')).toBe('balanced');
    expect(classifyModelTier('gpt-5-mini')).toBe('fast');
  });

  it('maps a saved manual selection', () => {
    const key = { id: 'k', provider: 'gemini', label: 'k', apiKey: 's', model: null, priority: 1, isEnabled: true, lastError: null, cooldownUntil: null };
    const [first] = buildRouterCandidates([key as never], { selection: 'provider:gemini:gemini-4-argon', intent: 'quick_lookup' });
    expect(first.model).toBe('gemini-4-hydrogen');
  });
});
