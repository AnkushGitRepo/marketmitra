// Picks the most natural-sounding voice already installed in the browser, for when no neural voice is available (#560).

export interface VoiceLike {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

const NATURAL = /google|natural|neural|online|siri|enhanced|premium/i;
const PREMIUM = /enhanced|premium/i;

function normalise(lang: string): string {
  return lang.replace('_', '-').toLowerCase();
}

/** The best voice for a BCP-47 language such as `hi-IN`, or null when the device has none for that language. */
export function pickBrowserVoice<T extends VoiceLike>(voices: readonly T[], language: string): T | null {
  const wanted = normalise(language);
  const base = wanted.split('-')[0];
  let best: T | null = null;
  let bestScore = 0;
  for (const voice of voices) {
    const lang = normalise(voice.lang);
    let score = 0;
    if (lang === wanted) score = 100;
    else if (lang.split('-')[0] === base) score = 50;
    else continue;
    if (NATURAL.test(voice.name)) score += 30;
    if (PREMIUM.test(voice.name)) score += 10;
    if (!voice.localService) score += 10;
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}
