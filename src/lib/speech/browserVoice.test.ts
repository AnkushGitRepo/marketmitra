import { describe, expect, it } from 'vitest';
import { pickBrowserVoice, type VoiceLike } from './browserVoice';

const v = (name: string, lang: string, localService = true): VoiceLike => ({ name, lang, localService });

describe('pickBrowserVoice', () => {
  it('prefers a natural-sounding voice in the right language', () => {
    const voices = [v('Robot', 'hi-IN'), v('Google हिन्दी', 'hi-IN', false), v('Samantha', 'en-US')];
    expect(pickBrowserVoice(voices, 'hi-IN')?.name).toBe('Google हिन्दी');
  });

  it('prefers a premium or enhanced voice over a plain one', () => {
    const voices = [v('Rishi', 'en-IN'), v('Rishi (Enhanced)', 'en-IN'), v('Neel (Premium)', 'en-IN')];
    expect(pickBrowserVoice(voices, 'en-IN')?.name).toMatch(/Premium|Enhanced/);
  });

  it('matches on the base language when the exact region is missing', () => {
    expect(pickBrowserVoice([v('Alex', 'en-US')], 'en-IN')?.name).toBe('Alex');
  });

  it('returns null when nothing matches or the list is empty', () => {
    expect(pickBrowserVoice([v('Alex', 'en-US')], 'ta-IN')).toBeNull();
    expect(pickBrowserVoice([], 'en-IN')).toBeNull();
  });
});
