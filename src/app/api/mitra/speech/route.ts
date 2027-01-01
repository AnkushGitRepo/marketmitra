import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import { listUserAiKeySecrets } from '@/lib/ai/keyVault';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { getPreferences } from '@/lib/preferences/store';
import { withRateLimit } from '@/lib/rateLimit';
import { detectSpeechLanguage } from '@/lib/speech/chunk';
import { MAX_SPEECH_CHARS } from '@/lib/speech/limits';
import { speechKeysFrom } from '@/lib/speech/keys';
import { pickSpeechProvider, resolveVoice } from '@/lib/speech/select';
import { synthesizeSpeech } from '@/lib/speech/synthesize';
import type { SpeechError } from '@/lib/speech/providers';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const bodySchema = z.object({ text: z.string().trim().min(1).max(MAX_SPEECH_CHARS) });

const STATUS: Record<Exclude<SpeechError, 'empty_text'>, number> = { invalid_key: 502, rate_limited: 429, provider_error: 502 };

function fail(error: string, status: number) {
  return NextResponse.json({ success: false, data: null, error }, { status });
}

/**
 * Speaks one chunk of a Mitra reply in a natural voice using the user's own saved key (#560, ADR 0103). The key never leaves the
 * server and nothing about the text is logged. A 422 `no_voice` means "use the browser's voice instead".
 */
async function handlePOST(req: Request) {
  const userId = await getCurrentUserId({ allowPat: false });
  if (!userId) return fail('Not authenticated', 401);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(`Send {"text": "..."} with 1 to ${MAX_SPEECH_CHARS} characters.`, 400);
  const { text } = parsed.data;

  const [prefs, stored, env] = await Promise.all([
    getPreferences(userId),
    listUserAiKeySecrets(userId).catch(() => []),
    // Self-host only: the helper returns the environment key only when the install is not hosted.
    getUserAiConfig(userId).catch(() => null),
  ]);

  const keys = speechKeysFrom(stored, env);
  const language = prefs.chat.replyLanguage === 'auto' ? detectSpeechLanguage(text) : prefs.chat.replyLanguage;
  const provider = pickSpeechProvider({ choice: prefs.chat.speechProvider, language, available: new Set(keys.keys()) });
  const apiKey = provider ? keys.get(provider) : undefined;
  if (!provider || !apiKey) return fail('no_voice', 422);

  const result = await synthesizeSpeech({ provider, apiKey, text, voice: resolveVoice(provider, prefs.chat.speechVoice), language });
  if (!result.ok) {
    if (result.error === 'empty_text') return fail('Send some text to speak.', 400);
    return fail(result.error, STATUS[result.error]);
  }

  return new Response(result.bytes as BodyInit, {
    status: 200,
    headers: { 'content-type': result.mime, 'cache-control': 'private, no-store', 'x-speech-provider': provider },
  });
}

export const POST = withRateLimit(handlePOST, 'ai');
