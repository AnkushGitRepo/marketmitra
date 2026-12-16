import { buildSpeechRequest, parseSpeechResponse, type SpeechRequestInput, type SpeechResult } from './providers';

const TIMEOUT_MS = 25_000;

/**
 * Speaks one chunk of text with the user's own key. Never throws and never puts the key, the text or the provider's error body
 * into the result: the caller gets audio or a short error code (#560, ADR 0103).
 */
export async function synthesizeSpeech(input: SpeechRequestInput, fetchFn: typeof fetch = fetch): Promise<SpeechResult> {
  if (!input.text.trim()) return { ok: false, error: 'empty_text' };
  const req = buildSpeechRequest({ ...input, text: input.text.trim() });
  try {
    const res = await fetchFn(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'invalid_key' };
    if (res.status === 429) return { ok: false, error: 'rate_limited' };
    if (!res.ok) return { ok: false, error: 'provider_error' };
    return await parseSpeechResponse(input.provider, res);
  } catch {
    return { ok: false, error: 'provider_error' };
  }
}
