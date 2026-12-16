import { describe, expect, it } from 'vitest';
import { chunkForPlayback, chunkForSpeech, detectSpeechLanguage } from './chunk';

describe('chunkForSpeech', () => {
  it('keeps short text as one chunk', () => {
    expect(chunkForSpeech('TCS is up today. Nifty is flat.', 200)).toEqual(['TCS is up today. Nifty is flat.']);
  });

  it('packs whole sentences and never exceeds the limit', () => {
    const text = 'First sentence here. Second sentence here. Third sentence here.';
    const chunks = chunkForSpeech(text, 45);
    expect(chunks).toEqual(['First sentence here. Second sentence here.', 'Third sentence here.']);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(45);
  });

  it('splits on the Devanagari danda too', () => {
    const chunks = chunkForSpeech('यह पहला वाक्य है। यह दूसरा वाक्य है। यह तीसरा वाक्य है।', 25);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join(' ')).toContain('दूसरा');
  });

  it('breaks one over-long sentence at spaces instead of dropping words', () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
    const chunks = chunkForSpeech(long, 50);
    expect(chunks.every((c) => c.length <= 50)).toBe(true);
    expect(chunks.join(' ')).toBe(long);
  });

  it('hard-splits a single token longer than the limit', () => {
    const chunks = chunkForSpeech('x'.repeat(120), 50);
    expect(chunks.map((c) => c.length)).toEqual([50, 50, 20]);
  });

  it('returns nothing for blank text and drops empty chunks', () => {
    expect(chunkForSpeech('   \n  ', 100)).toEqual([]);
    expect(chunkForSpeech('', 100)).toEqual([]);
  });
});

describe('chunkForPlayback', () => {
  it('starts with a small chunk, then packs larger ones', () => {
    const sentence = 'This is one sentence of about forty chars.';
    const text = Array.from({ length: 12 }, () => sentence).join(' ');
    const chunks = chunkForPlayback(text, 100, 200);
    expect(chunks[0].length).toBeLessThanOrEqual(100);
    expect(chunks.slice(1).every((c) => c.length <= 200)).toBe(true);
    expect(chunks.join(' ')).toBe(text);
    expect(chunks.length).toBeGreaterThan(2);
  });

  it('keeps a short reply as a single chunk and returns nothing for blank text', () => {
    expect(chunkForPlayback('Hello there.', 100, 200)).toEqual(['Hello there.']);
    expect(chunkForPlayback('  ', 100, 200)).toEqual([]);
  });
});

describe('detectSpeechLanguage', () => {
  it('reads the dominant script', () => {
    expect(detectSpeechLanguage('यह बाज़ार आज ऊपर है')).toBe('hi');
    expect(detectSpeechLanguage('இன்று சந்தை உயர்ந்தது')).toBe('ta');
    expect(detectSpeechLanguage('ఈ రోజు మార్కెట్ పెరిగింది')).toBe('te');
    expect(detectSpeechLanguage('আজ বাজার বেড়েছে')).toBe('bn');
    expect(detectSpeechLanguage('ਅੱਜ ਬਾਜ਼ਾਰ ਵਧਿਆ')).toBe('pa');
    expect(detectSpeechLanguage('આજે બજાર વધ્યું')).toBe('gu');
    expect(detectSpeechLanguage('ಇಂದು ಮಾರುಕಟ್ಟೆ ಏರಿತು')).toBe('kn');
    expect(detectSpeechLanguage('ഇന്ന് വിപണി ഉയർന്നു')).toBe('ml');
  });

  it('treats Latin text as English and ignores digits and symbols', () => {
    expect(detectSpeechLanguage('TCS rose 2.4% to ₹4,120')).toBe('en');
    expect(detectSpeechLanguage('1234 ₹ %')).toBe('en');
  });

  it('uses the script that has the most letters in mixed text', () => {
    expect(detectSpeechLanguage('आज TCS का share price बढ़ गया और बाज़ार भी ऊपर है')).toBe('hi');
  });
});
