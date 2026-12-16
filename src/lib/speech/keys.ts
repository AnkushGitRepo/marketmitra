import { SPEECH_PROVIDER_IDS, type SpeechProviderId } from './select';

export interface KeyLike {
  readonly provider: string;
  readonly apiKey: string;
  readonly isEnabled: boolean;
  readonly lastError: string | null;
  readonly priority: number;
}

function isSpeechProvider(id: string): id is SpeechProviderId {
  return (SPEECH_PROVIDER_IDS as readonly string[]).includes(id);
}

/**
 * The key to use for each voice provider: the user's highest-priority enabled key that is not known to be invalid, then
 * (self-host only, the caller decides) the environment key for a provider with none stored. Providers that cannot speak are ignored.
 */
export function speechKeysFrom(
  stored: readonly KeyLike[],
  env: { readonly provider: string; readonly apiKey: string } | null,
): ReadonlyMap<SpeechProviderId, string> {
  const keys = new Map<SpeechProviderId, string>();
  const usable = [...stored].filter((k) => k.isEnabled && k.lastError !== 'invalid_key').sort((a, b) => a.priority - b.priority);
  for (const k of usable) {
    if (isSpeechProvider(k.provider) && !keys.has(k.provider)) keys.set(k.provider, k.apiKey);
  }
  if (env && isSpeechProvider(env.provider) && !keys.has(env.provider)) keys.set(env.provider, env.apiKey);
  return keys;
}
