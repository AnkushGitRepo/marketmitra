import type { ReplyLanguage } from '@/lib/mitra-chat/languages';

// Pure text helpers for speech (#560): split a reply into pieces a voice API accepts, and guess the language from the script.

function hardSplit(piece: string, max: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < piece.length; i += max) out.push(piece.slice(i, i + max));
  return out;
}

/** Splits one over-long sentence at spaces, hard-splitting a single token that is itself too long. */
function splitLong(sentence: string, max: number): string[] {
  const out: string[] = [];
  let current = '';
  for (const word of sentence.split(/\s+/)) {
    if (word.length > max) {
      if (current) out.push(current);
      current = '';
      out.push(...hardSplit(word, max));
      continue;
    }
    const next = current ? `${current} ${word}` : word;
    if (next.length > max) {
      out.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Splits text into chunks of at most `max` characters, at sentence ends where possible (including the Hindi danda). */
export function chunkForSpeech(text: string, max: number): string[] {
  const sentences = text
    .split(/(?<=[.!?।॥])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pieces = sentences.flatMap((s) => (s.length > max ? splitLong(s, max) : [s]));

  const chunks: string[] = [];
  let current = '';
  for (const piece of pieces) {
    const next = current ? `${current} ${piece}` : piece;
    if (next.length > max) {
      chunks.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** A small first chunk so speech starts fast, then larger ones, all at sentence ends where possible. */
export function chunkForPlayback(text: string, firstMax: number, max: number): string[] {
  const [first, ...smallRest] = chunkForSpeech(text, firstMax);
  if (first === undefined) return [];
  return [first, ...chunkForSpeech(smallRest.join(' '), max)];
}

const SCRIPTS: ReadonlyArray<{ readonly pattern: RegExp; readonly language: ReplyLanguage }> = [
  { pattern: /\p{Script=Devanagari}/gu, language: 'hi' },
  { pattern: /\p{Script=Bengali}/gu, language: 'bn' },
  { pattern: /\p{Script=Gurmukhi}/gu, language: 'pa' },
  { pattern: /\p{Script=Gujarati}/gu, language: 'gu' },
  { pattern: /\p{Script=Tamil}/gu, language: 'ta' },
  { pattern: /\p{Script=Telugu}/gu, language: 'te' },
  { pattern: /\p{Script=Kannada}/gu, language: 'kn' },
  { pattern: /\p{Script=Malayalam}/gu, language: 'ml' },
  { pattern: /[A-Za-z]/g, language: 'en' },
];

/** The language of the script that has the most letters; English when there are no letters. Used when the reply language is "match what I write". */
export function detectSpeechLanguage(text: string): ReplyLanguage {
  let best: ReplyLanguage = 'en';
  let bestCount = 0;
  for (const { pattern, language } of SCRIPTS) {
    const count = text.match(pattern)?.length ?? 0;
    if (count > bestCount) {
      best = language;
      bestCount = count;
    }
  }
  return best;
}
