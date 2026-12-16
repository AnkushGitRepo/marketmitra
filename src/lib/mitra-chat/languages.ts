// The languages Mitra chat can reply, dictate and speak in (#559, ADR 0102). Plain data and pure
// helpers with no SDK imports, so settings, the chat routes and the speech code share one list.

export const REPLY_LANGUAGE_IDS = ['auto', 'en', 'hi', 'hinglish', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml', 'pa'] as const;

export type ReplyLanguage = (typeof REPLY_LANGUAGE_IDS)[number];

export interface ReplyLanguageInfo {
  readonly id: ReplyLanguage;
  /** English name, used in settings and in the prompt. */
  readonly label: string;
  /** The language written in its own script, so people can find it. */
  readonly native: string;
  /** BCP-47 code speech services expect; null for `auto`. */
  readonly speech: string | null;
  /** BCP-47 code for browser dictation; null for `auto`. Hinglish uses en-IN so the transcript comes out in Roman letters. */
  readonly dictation: string | null;
}

export const REPLY_LANGUAGES: readonly ReplyLanguageInfo[] = [
  { id: 'auto', label: 'Match what I write', native: 'Auto', speech: null, dictation: null },
  { id: 'en', label: 'English', native: 'English', speech: 'en-IN', dictation: 'en-IN' },
  { id: 'hi', label: 'Hindi', native: 'हिन्दी', speech: 'hi-IN', dictation: 'hi-IN' },
  { id: 'hinglish', label: 'Hinglish', native: 'Hinglish', speech: 'hi-IN', dictation: 'en-IN' },
  { id: 'ta', label: 'Tamil', native: 'தமிழ்', speech: 'ta-IN', dictation: 'ta-IN' },
  { id: 'te', label: 'Telugu', native: 'తెలుగు', speech: 'te-IN', dictation: 'te-IN' },
  { id: 'bn', label: 'Bengali', native: 'বাংলা', speech: 'bn-IN', dictation: 'bn-IN' },
  { id: 'mr', label: 'Marathi', native: 'मराठी', speech: 'mr-IN', dictation: 'mr-IN' },
  { id: 'gu', label: 'Gujarati', native: 'ગુજરાતી', speech: 'gu-IN', dictation: 'gu-IN' },
  { id: 'kn', label: 'Kannada', native: 'ಕನ್ನಡ', speech: 'kn-IN', dictation: 'kn-IN' },
  { id: 'ml', label: 'Malayalam', native: 'മലയാളം', speech: 'ml-IN', dictation: 'ml-IN' },
  { id: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', speech: 'pa-IN', dictation: 'pa-IN' },
];

function infoFor(id: ReplyLanguage): ReplyLanguageInfo {
  return REPLY_LANGUAGES.find((l) => l.id === id) ?? REPLY_LANGUAGES[0];
}

/** The BCP-47 code for speech output, or null when the language is left to the text itself. */
export function speechCodeFor(id: ReplyLanguage): string | null {
  return infoFor(id).speech;
}

/** The BCP-47 code for browser dictation, or null for "match the browser". */
export function dictationCodeFor(id: ReplyLanguage): string | null {
  return infoFor(id).dictation;
}

/** The dictation language to use: an explicit dictation choice wins, otherwise follow the reply language, otherwise the browser's. */
export function effectiveDictationLanguage(dictation: string, reply: ReplyLanguage): string {
  if (dictation !== 'auto') return dictation;
  return dictationCodeFor(reply) ?? 'auto';
}

const KEEP_EXACT =
  'Keep ticker symbols, company and fund names, ₹ amounts, dates, percentages and every figure exactly as the data gives them, and keep common finance terms (P/E, SIP, NAV, EBITDA) recognisable; use lakh and crore where Indian readers would. Formatting stays markdown, and the follow-up block keeps its tags in English but its questions in the chosen language.';

const STILL_GUARDED = 'The rules about never giving investment advice apply in every language, with the same meaning.';

/** The system-prompt block that sets the reply language. Never weakens the guardrail, which is always appended after it. */
export function languageInstruction(id: ReplyLanguage): string {
  if (id === 'auto') {
    return [
      '--- REPLY LANGUAGE ---',
      'Mirror the language and script the user writes in: English, Hindi in Devanagari, Hinglish (Hindi written in Roman letters, mixed with English), or another Indian language. If the user mixes languages, mirror the mix. If it is unclear, use English. If the user asks for a different language, switch to it.',
      KEEP_EXACT,
      STILL_GUARDED,
    ].join('\n');
  }

  const info = infoFor(id);
  const how =
    id === 'hinglish'
      ? 'Reply in Hinglish: natural spoken Hindi written in Roman letters, mixed with English finance words the way people talk in India, never in Devanagari.'
      : id === 'hi'
        ? 'Reply in Hindi, written in Devanagari.'
        : `Reply in ${info.label} (${info.native}), written in its own script.`;
  return [
    '--- REPLY LANGUAGE ---',
    `${how} Do this even when the question is in another language, unless the user explicitly asks you to switch.`,
    KEEP_EXACT,
    STILL_GUARDED,
  ].join('\n');
}
