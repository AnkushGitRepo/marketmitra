import type { AiProvider } from './providerCatalog';

export type ProviderLogoKind = AiProvider | 'auto';

/** Canonical domains for Logo.dev brand mark lookup across every supported provider. */
export const PROVIDER_LOGO_DOMAINS: Readonly<Record<AiProvider, string>> = {
  gemini: 'google.com',
  openai: 'openai.com',
  anthropic: 'anthropic.com',
  openrouter: 'openrouter.ai',
  groq: 'groq.com',
  mistral: 'mistral.ai',
  deepseek: 'deepseek.com',
  xai: 'x.ai',
  together: 'together.ai',
  cerebras: 'cerebras.ai',
  sarvam: 'sarvam.ai',
};

const LOGO_DEV_HOST = 'https://img.logo.dev';

/** Reads the client-safe Logo.dev publishable token inlined by Next.js. */
export function getPublicLogoDevToken(): string {
  const primary = process.env.NEXT_PUBLIC_LOGO_DEV_KEY?.trim();
  if (primary) return primary;
  return process.env.NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY?.trim() ?? '';
}

/**
 * Builds the Logo.dev CDN URL (`format=png&retina=true&fallback=404`) for a provider,
 * or returns `null` for `auto`, an empty token, or a secret (`sk_`) token that must never be exposed in URLs.
 */
export function providerLogoUrl(provider: ProviderLogoKind, token: string, size = 24): string | null {
  if (provider === 'auto') return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed.startsWith('sk_')) return null;

  const domain = PROVIDER_LOGO_DOMAINS[provider];
  const clampedSize = Math.min(128, Math.max(24, Math.round(Number.isFinite(size) ? size : 24)));
  const params = new URLSearchParams({
    token: trimmed,
    size: String(clampedSize),
    format: 'png',
    retina: 'true',
    fallback: '404',
  });
  return `${LOGO_DEV_HOST}/${domain}?${params.toString()}`;
}
