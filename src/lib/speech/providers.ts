import { speechCodeFor, type ReplyLanguage } from '@/lib/mitra-chat/languages';
import type { SpeechProviderId } from './select';

// Request builders and response parsers for the three voice APIs (#560, ADR 0103). Pure: the caller does the fetch.
// Gemini: aistudio.google.com/docs/speech-generation. Sarvam: docs.sarvam.ai (text-to-speech/convert). OpenAI: /v1/audio/speech.

export type SpeechError = 'empty_text' | 'invalid_key' | 'rate_limited' | 'provider_error';

export interface SpeechRequestInput {
  readonly provider: SpeechProviderId;
  readonly apiKey: string;
  readonly text: string;
  readonly voice: string;
  readonly language: ReplyLanguage;
}

export interface SpeechRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type SpeechResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly mime: string }
  | { readonly ok: false; readonly error: SpeechError };

export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
export const SARVAM_TTS_MODEL = 'bulbul:v3';
export const OPENAI_TTS_MODEL = 'gpt-4o-mini-tts';

const STYLE = 'Warm, clear and natural, at an unhurried pace, like a calm friend who understands markets.';

export function buildSpeechRequest(input: SpeechRequestInput): SpeechRequest {
  const json = { 'content-type': 'application/json' };
  switch (input.provider) {
    case 'gemini':
      return {
        url: 'https://generativelanguage.googleapis.com/v1beta/interactions',
        headers: { ...json, 'x-goog-api-key': input.apiKey },
        body: JSON.stringify({
          model: GEMINI_TTS_MODEL,
          input: [
            {
              type: 'user_input',
              content: [{ type: 'text', text: input.text, annotations: [{ type: 'speech_metadata', style: STYLE }] }],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice: input.voice }] },
        }),
      };
    case 'sarvam':
      return {
        url: 'https://api.sarvam.ai/text-to-speech',
        headers: { ...json, 'api-subscription-key': input.apiKey },
        body: JSON.stringify({
          text: input.text,
          language_code: speechCodeFor(input.language) ?? 'en-IN',
          model: SARVAM_TTS_MODEL,
          speaker: input.voice,
          output_audio_codec: 'mp3',
          enable_preprocessing: true,
        }),
      };
    case 'openai':
      return {
        url: 'https://api.openai.com/v1/audio/speech',
        headers: { ...json, authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify({
          model: OPENAI_TTS_MODEL,
          input: input.text,
          voice: input.voice,
          response_format: 'mp3',
          instructions: STYLE,
        }),
      };
  }
}

const FAILED: SpeechResult = { ok: false, error: 'provider_error' };

function decodeBase64(data: string): Uint8Array {
  return new Uint8Array(Buffer.from(data, 'base64'));
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function geminiAudio(json: unknown): string | null {
  const steps = (json as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) return null;
  for (const step of steps as Array<{ type?: string; content?: Array<{ type?: string; data?: unknown }> }>) {
    if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
    const audio = step.content.find((c) => c?.type === 'audio' && typeof c.data === 'string' && c.data.length > 0);
    if (audio) return audio.data as string;
  }
  return null;
}

/** Turns a provider's HTTP response into audio bytes. Every shape problem is a `provider_error`, never an exception. */
export async function parseSpeechResponse(provider: SpeechProviderId, res: Response): Promise<SpeechResult> {
  if (provider === 'openai') {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) return FAILED;
    // OpenAI documents a generic octet-stream; the audio element needs an audio type, and we always ask for mp3.
    const type = res.headers.get('content-type') ?? '';
    return { ok: true, bytes, mime: type.startsWith('audio/') ? type : 'audio/mpeg' };
  }
  const json = await readJson(res);
  if (provider === 'gemini') {
    const data = geminiAudio(json);
    return data ? { ok: true, bytes: decodeBase64(data), mime: 'audio/wav' } : FAILED;
  }
  const audios = (json as { audios?: unknown })?.audios;
  if (!Array.isArray(audios) || audios.length === 0 || !audios.every((a) => typeof a === 'string')) return FAILED;
  const bytes = decodeBase64((audios as string[]).join(''));
  return bytes.length > 0 ? { ok: true, bytes, mime: 'audio/mpeg' } : FAILED;
}
