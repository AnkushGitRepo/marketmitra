# 0103 — Natural voices for Listen (Gemini, Sarvam, OpenAI) with the browser voice as the fallback

Status: accepted (2026-12-16, issue #560).

## Context

Listen on a Mitra reply used the browser's built-in Web Speech voice, which sounds robotic and is weak in Indian languages. The maintainer wanted voices
comparable to Gemini's and Sarvam's. Anthropic has no text-to-speech API, so there is no Anthropic voice to add. Per ADR 0011 and 0016 there is no paid tier:
speech has to use the user's own key, the same bring-your-own model as chat.

## Decision

- **A server route, `POST /api/mitra/speech`**, takes up to 800 characters and returns audio. It reads the user's saved keys (`lib/speech/keys.ts`), picks a provider,
  calls it from the server (the key never reaches the browser, and the text is not stored or logged) and streams the bytes back with `Cache-Control: private, no-store`.
  A 422 `no_voice` means "use the browser voice".
- **Providers** (`lib/speech/providers.ts`, pure builders and parsers, one place to fix when a vendor changes):
  Gemini `gemini-3.8-flash-tts` through `/v1beta/interactions` (language auto-detected, 30 voices), Sarvam `bulbul:v3` through `/text-to-speech` (11 Indian language codes,
  2,500 characters per call), OpenAI `gpt-4o-mini-tts` through `/v1/audio/speech`.
- **Choice** (`lib/speech/select.ts`): `chat.speechProvider` is `auto`, one provider, or `browser`; `chat.speechVoice` is a voice from a short curated list per provider.
  On `auto`, English prefers Gemini then OpenAI then Sarvam, and Indian languages prefer Sarvam then Gemini then OpenAI, among providers the user has a key for. An explicit
  choice with no key falls back to `auto`.
- **Language** comes from `chat.replyLanguage` (ADR 0102), or from the script of the text when that is "match what I write" (`detectSpeechLanguage`). Hinglish in Roman letters
  is read with the English voice unless the user chose Hinglish, which maps to `hi-IN`.
- **The client** splits the reply into a small first piece (250 characters, so speech starts quickly) and then pieces of 600 (`chunkForPlayback`), plays them back to back while fetching the next, and on any failure speaks the rest
  with the best installed browser voice (`pickBrowserVoice` prefers Google, "natural", "enhanced" and "premium" voices). After a `no_voice` it does not ask the server again for a minute.

## Consequences

- Each Listen costs the user's own provider quota (Gemini has a free tier; Sarvam and OpenAI bill per character). Settings says which providers are used.
- A reply is spoken in several requests, all under the default rate limit. The limits are small on purpose: Gemini answers with 24 kHz WAV (about 48 KB per second) and a Vercel function response is capped at 4.5 MB, so 800 characters (about 50 seconds) stays well under it (`lib/speech/limits.ts`).
- **OpenAI's TTS models are scheduled to shut down on 6 January 2027** (`gpt-4o-mini-tts` and `tts-1`; the docs' replacement is a Realtime API model that `/v1/audio/speech` does not accept). The OpenAI voice is kept because it was asked for, but it will stop working then; it should be removed or moved to the Realtime API in a follow-up. The default OpenAI voice is `marin`, which the docs recommend.
- Safari and iOS only play audio started from a tap, and the audio here arrives after a network call. `unlockPlayback` plays a silent clip from the tap and swaps the real audio in later; this is unverified on a real iPhone (see POST-PAUSE-CHECKS).
- **Checked live (2026-12-16, local self-host install, the maintainer's own saved keys):** an English sentence came back from Gemini as a 24 kHz WAV and a Hindi sentence from Sarvam as a 128 kbps MP3, both through `/api/mitra/speech`. Not checked live: OpenAI (its shape is from the docs only), a long reply, Hinglish, and playback in a browser or on Safari/iOS.
- Gemini's interactions API is `v1beta`, so its TTS call may change; the builder is the only place to edit.
- Caching audio is deliberately not done: replies are private and the keys are the user's.
