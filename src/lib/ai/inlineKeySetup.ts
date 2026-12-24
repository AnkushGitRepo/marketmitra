// The one-minute "add a key" guide shown on the AI cards (#654). Plain data and two small checks, so the component stays thin and the
// rules test without a browser. The route (`POST /api/settings/ai/keys`) still validates the key with the provider before it stores it.

import type { AiProvider } from './providerCatalog';

/** The provider the quick setup offers: Google Gemini has a free tier that needs no card. Others stay in Settings. */
export const INLINE_KEY_PROVIDER: AiProvider = 'gemini';

/** Same bounds as the keys route's schema (min 10, max 400). */
const MIN_KEY_LENGTH = 10;
const MAX_KEY_LENGTH = 400;

export const INLINE_KEY_STEPS: readonly string[] = [
  'Open Google AI Studio and sign in with a Google account.',
  'Choose "Create API key" and copy it.',
  'Paste it below and press "Save and test".',
];

export type PastedKeyCheck = { readonly ok: true; readonly key: string } | { readonly ok: false; readonly message: string };

/** Checks what was pasted before it is sent. Catches the usual slips (empty box, wrong text copied) with a plain reason. */
export function checkPastedKey(raw: string): PastedKeyCheck {
  const key = raw.trim();
  if (key.length === 0) return { ok: false, message: 'Paste your API key first.' };
  if (/\s/.test(key)) return { ok: false, message: 'That has spaces or line breaks in it. Copy just the key.' };
  if (key.length < MIN_KEY_LENGTH) return { ok: false, message: 'That is too short to be an API key.' };
  if (key.length > MAX_KEY_LENGTH) return { ok: false, message: 'That is too long to be an API key. Copy just the key.' };
  return { ok: true, key };
}

/** The sentence shown when saving fails: the server's reason when it gave one. */
export function saveErrorText(serverError: string | undefined): string {
  return serverError && serverError.trim().length > 0 ? serverError : 'Could not save the key. Try again.';
}
