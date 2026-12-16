import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn(),
  getPreferences: vi.fn(),
  listUserAiKeySecrets: vi.fn(),
  getUserAiConfig: vi.fn(),
  synthesizeSpeech: vi.fn(),
}));

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/preferences/store', () => ({ getPreferences: h.getPreferences }));
vi.mock('@/lib/ai/keyVault', () => ({ listUserAiKeySecrets: h.listUserAiKeySecrets }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: h.getUserAiConfig }));
vi.mock('@/lib/speech/synthesize', () => ({ synthesizeSpeech: h.synthesizeSpeech }));

const { POST } = await import('./route');

const prefs = (chat: Record<string, unknown> = {}) => ({ chat: { replyLanguage: 'auto', speechProvider: 'auto', speechVoice: '', ...chat } });
const key = (provider: string, apiKey: string) => ({ provider, apiKey, isEnabled: true, lastError: null, priority: 1 });
const post = (body: unknown) => POST(new Request('http://x/api/mitra/speech', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/mitra/speech', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getCurrentUserId.mockResolvedValue('u1');
    h.getPreferences.mockResolvedValue(prefs());
    h.listUserAiKeySecrets.mockResolvedValue([key('gemini', 'G'), key('sarvam', 'S')]);
    h.getUserAiConfig.mockResolvedValue(null);
    h.synthesizeSpeech.mockResolvedValue({ ok: true, bytes: new Uint8Array([1, 2, 3]), mime: 'audio/mpeg' });
  });

  it('requires a signed-in user', async () => {
    h.getCurrentUserId.mockResolvedValue(null);
    expect((await post({ text: 'hi' })).status).toBe(401);
  });

  it('rejects empty, oversized and malformed bodies', async () => {
    expect((await post({ text: '' })).status).toBe(400);
    expect((await post({ text: 'x'.repeat(2001) })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await POST(new Request('http://x', { method: 'POST', body: 'nope' }))).status).toBe(400);
  });

  it('returns the audio bytes with their type and never caches them', async () => {
    const res = await post({ text: 'TCS is up today.' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-speech-provider')).toBe('gemini');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('detects the script when the reply language is auto and prefers Sarvam for Hindi', async () => {
    await post({ text: 'आज बाज़ार ऊपर है' });
    expect(h.synthesizeSpeech).toHaveBeenCalledWith(expect.objectContaining({ provider: 'sarvam', apiKey: 'S', language: 'hi' }));
  });

  it('uses the saved reply language and voice', async () => {
    h.getPreferences.mockResolvedValue(prefs({ replyLanguage: 'ta', speechProvider: 'gemini', speechVoice: 'Puck' }));
    await post({ text: 'hello' });
    expect(h.synthesizeSpeech).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini', voice: 'Puck', language: 'ta' }));
  });

  it('answers 422 no_voice when the user has no key that can speak or chose the browser voice', async () => {
    h.listUserAiKeySecrets.mockResolvedValue([key('anthropic', 'A')]);
    const none = await post({ text: 'hi' });
    expect(none.status).toBe(422);
    expect((await none.json()).error).toBe('no_voice');
    h.listUserAiKeySecrets.mockResolvedValue([key('gemini', 'G')]);
    h.getPreferences.mockResolvedValue(prefs({ speechProvider: 'browser' }));
    expect((await post({ text: 'hi' })).status).toBe(422);
    expect(h.synthesizeSpeech).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid_key', 502],
    ['rate_limited', 429],
    ['provider_error', 502],
  ])('maps a %s failure to HTTP %i without leaking the key', async (error, status) => {
    h.synthesizeSpeech.mockResolvedValue({ ok: false, error });
    const res = await post({ text: 'hi' });
    expect(res.status).toBe(status);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain('"G"');
    expect(text).toContain(error);
  });
});
