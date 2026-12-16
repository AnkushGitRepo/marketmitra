import { describe, expect, it } from 'vitest';
import { buildSpeechRequest, parseSpeechResponse } from './providers';

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('buildSpeechRequest', () => {
  it('builds a Gemini TTS interactions call with the key in a header, not the URL', () => {
    const r = buildSpeechRequest({ provider: 'gemini', apiKey: 'KEY', text: 'नमस्ते', voice: 'Kore', language: 'hi' });
    expect(r.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    expect(r.url).not.toContain('KEY');
    expect(r.headers['x-goog-api-key']).toBe('KEY');
    const body = JSON.parse(r.body);
    expect(body.model).toBe('gemini-3.8-flash-tts');
    expect(body.response_format).toEqual({ type: 'audio' });
    expect(body.generation_config.speech_config).toEqual([{ voice: 'Kore' }]);
    expect(body.input[0].content[0].text).toBe('नमस्ते');
  });

  it('builds a Sarvam call with the language code and the v3 speaker', () => {
    const r = buildSpeechRequest({ provider: 'sarvam', apiKey: 'KEY', text: 'Namaste', voice: 'shubh', language: 'ta' });
    expect(r.url).toBe('https://api.sarvam.ai/text-to-speech');
    expect(r.headers['api-subscription-key']).toBe('KEY');
    const body = JSON.parse(r.body);
    expect(body).toMatchObject({ text: 'Namaste', language_code: 'ta-IN', model: 'bulbul:v3', speaker: 'shubh', output_audio_codec: 'mp3' });
  });

  it('maps Hinglish to hi-IN and auto to en-IN for Sarvam', () => {
    expect(JSON.parse(buildSpeechRequest({ provider: 'sarvam', apiKey: 'k', text: 'x', voice: 'shubh', language: 'hinglish' }).body).language_code).toBe('hi-IN');
    expect(JSON.parse(buildSpeechRequest({ provider: 'sarvam', apiKey: 'k', text: 'x', voice: 'shubh', language: 'auto' }).body).language_code).toBe('en-IN');
  });

  it('builds an OpenAI speech call that asks for mp3', () => {
    const r = buildSpeechRequest({ provider: 'openai', apiKey: 'KEY', text: 'Hello', voice: 'nova', language: 'en' });
    expect(r.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(r.headers.authorization).toBe('Bearer KEY');
    expect(JSON.parse(r.body)).toMatchObject({ model: 'gpt-4o-mini-tts', input: 'Hello', voice: 'nova', response_format: 'mp3' });
  });
});

describe('parseSpeechResponse', () => {
  it('reads the base64 audio step from a Gemini response', async () => {
    const res = new Response(JSON.stringify({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'audio', data: b64('WAVDATA') }] }] }));
    const out = await parseSpeechResponse('gemini', res);
    expect(out).toEqual({ ok: true, bytes: new TextEncoder().encode('WAVDATA'), mime: 'audio/wav' });
  });

  it('joins and decodes the Sarvam audios array as mp3', async () => {
    const res = new Response(JSON.stringify({ request_id: 'r', audios: [b64('MP3!')] }));
    const out = await parseSpeechResponse('sarvam', res);
    expect(out).toEqual({ ok: true, bytes: new TextEncoder().encode('MP3!'), mime: 'audio/mpeg' });
  });

  it('takes the raw bytes from OpenAI', async () => {
    const res = new Response(new TextEncoder().encode('RAW'), { headers: { 'content-type': 'audio/mpeg' } });
    expect(await parseSpeechResponse('openai', res)).toEqual({ ok: true, bytes: new TextEncoder().encode('RAW'), mime: 'audio/mpeg' });
  });

  it('labels OpenAI audio as mpeg when the server only says octet-stream', async () => {
    const res = new Response(new TextEncoder().encode('RAW'), { headers: { 'content-type': 'application/octet-stream' } });
    expect(await parseSpeechResponse('openai', res)).toMatchObject({ ok: true, mime: 'audio/mpeg' });
  });

  it('reports a missing audio payload instead of returning empty audio', async () => {
    const gem = await parseSpeechResponse('gemini', new Response(JSON.stringify({ steps: [] })));
    expect(gem).toEqual({ ok: false, error: 'provider_error' });
    const sar = await parseSpeechResponse('sarvam', new Response(JSON.stringify({ audios: [] })));
    expect(sar).toEqual({ ok: false, error: 'provider_error' });
    const bad = await parseSpeechResponse('sarvam', new Response('not json'));
    expect(bad).toEqual({ ok: false, error: 'provider_error' });
  });
});
