import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_PROVIDER_IDS } from './providerCatalog';
import { PROVIDER_LOGO_DOMAINS, getPublicLogoDevToken, providerLogoUrl } from './providerLogos';

describe('PROVIDER_LOGO_DOMAINS', () => {
  it('defines a domain for every supported AI provider', () => {
    for (const id of AI_PROVIDER_IDS) {
      expect(PROVIDER_LOGO_DOMAINS[id]).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/);
    }
  });
});

describe('providerLogoUrl', () => {
  it('returns null for auto or empty token', () => {
    expect(providerLogoUrl('auto', 'pk_test_123', 18)).toBeNull();
    expect(providerLogoUrl('gemini', '', 18)).toBeNull();
    expect(providerLogoUrl('gemini', '   ', 18)).toBeNull();
  });

  it('rejects secret keys (sk_*) so they are never placed in client image URLs', () => {
    expect(providerLogoUrl('openai', 'sk_live_should_never_expose', 24)).toBeNull();
  });

  it('builds a PNG retina fallback=404 Logo.dev URL with clamped size', () => {
    const url = providerLogoUrl('anthropic', 'pk_demo_key', 16);
    expect(url).toBe('https://img.logo.dev/anthropic.com?token=pk_demo_key&size=24&format=png&retina=true&fallback=404');

    const large = providerLogoUrl('openai', 'pk_demo_key', 200);
    expect(large).toBe('https://img.logo.dev/openai.com?token=pk_demo_key&size=128&format=png&retina=true&fallback=404');
  });
});

describe('getPublicLogoDevToken', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('prefers NEXT_PUBLIC_LOGO_DEV_KEY and falls back to NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY', () => {
    vi.stubEnv('NEXT_PUBLIC_LOGO_DEV_KEY', ' pk_primary ');
    vi.stubEnv('NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY', 'pk_secondary');
    expect(getPublicLogoDevToken()).toBe('pk_primary');

    vi.stubEnv('NEXT_PUBLIC_LOGO_DEV_KEY', '');
    expect(getPublicLogoDevToken()).toBe('pk_secondary');
  });
});
