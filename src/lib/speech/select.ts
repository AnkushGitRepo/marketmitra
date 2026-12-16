import type { ReplyLanguage } from '@/lib/mitra-chat/languages';

// Which voice provider speaks a reply, and with which voice (#560, ADR 0103). Plain data and pure choices.

export const SPEECH_PROVIDER_IDS = ['gemini', 'sarvam', 'openai'] as const;
export type SpeechProviderId = (typeof SPEECH_PROVIDER_IDS)[number];

/** `auto` picks the best provider the user has a key for, `browser` always uses the device's own voice. */
export const SPEECH_CHOICES = ['auto', ...SPEECH_PROVIDER_IDS, 'browser'] as const;
export type SpeechChoice = (typeof SPEECH_CHOICES)[number];

export interface ProviderVoices {
  readonly label: string;
  readonly default: string;
  readonly voices: readonly string[];
}

export const SPEECH_VOICES: Readonly<Record<SpeechProviderId, ProviderVoices>> = {
  gemini: { label: 'Google Gemini', default: 'Kore', voices: ['Kore', 'Puck', 'Charon', 'Sulafat', 'Achird', 'Zephyr', 'Aoede', 'Fenrir'] },
  sarvam: { label: 'Sarvam Bulbul', default: 'shubh', voices: ['shubh', 'priya', 'ritu', 'aditya', 'neha', 'rahul', 'kabir', 'simran'] },
  openai: { label: 'OpenAI', default: 'marin', voices: ['marin', 'cedar', 'nova', 'alloy', 'shimmer', 'onyx', 'echo', 'fable'] },
};

/** The chosen voice if it is one we list for that provider, otherwise the provider's default. */
export function resolveVoice(provider: SpeechProviderId, voice: string): string {
  const info = SPEECH_VOICES[provider];
  return info.voices.includes(voice) ? voice : info.default;
}

const ENGLISH_ORDER: readonly SpeechProviderId[] = ['gemini', 'openai', 'sarvam'];
const INDIAN_ORDER: readonly SpeechProviderId[] = ['sarvam', 'gemini', 'openai'];

export interface PickSpeechProviderInput {
  readonly choice: SpeechChoice;
  /** The language being spoken (already detected when the setting is "match what I write"). */
  readonly language: ReplyLanguage;
  /** Providers the user has a usable key for. */
  readonly available: ReadonlySet<SpeechProviderId>;
}

/** Returns the provider to call, or null to use the browser voice. An explicit choice without a key falls back to auto. */
export function pickSpeechProvider({ choice, language, available }: PickSpeechProviderInput): SpeechProviderId | null {
  if (choice === 'browser') return null;
  if (choice !== 'auto' && available.has(choice)) return choice;
  const order = language === 'en' || language === 'auto' ? ENGLISH_ORDER : INDIAN_ORDER;
  return order.find((p) => available.has(p)) ?? null;
}
