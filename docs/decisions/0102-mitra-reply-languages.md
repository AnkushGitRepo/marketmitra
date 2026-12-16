# 0102 — Mitra chat in English, Hindi, Hinglish and eight Indian languages

Status: accepted (2026-12-16, issue #559).

## Context

Mitra answered in whatever language the model chose, and the only language setting was for dictation (English and Hindi). Indian users ask in Hindi,
Hinglish (Hindi in Roman letters mixed with English) and their own language, and want the answer, the microphone and Listen to agree.

## Decision

- **One list, `lib/mitra-chat/languages.ts`:** `auto`, English, Hindi, Hinglish, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi. Each entry carries its
  English name, its own-script name, a speech code (for Listen, #560) and a dictation code. Hinglish dictates with `en-IN` so the transcript comes out in Roman letters,
  and speaks with `hi-IN`.
- **`preferences.chat.replyLanguage`** (default `auto`). `auto` tells the model to mirror the language and script the user writes in; a fixed language is used even
  when the question is in another one, unless the user asks to switch. Unknown stored values fall back to `auto`.
- **A `REPLY LANGUAGE` block in the system prompt**, added by `composeMitraPrompt` for both the workspace chat and the drawer, always *before* the guardrail footer, so
  nothing in it can outrank `GUARDRAIL`. It keeps tickers, names, ₹ figures and finance terms exact, and restates that the no-advice rules hold in every language.
- **Dictation** language is the explicit dictation setting if there is one, otherwise it follows the reply language, otherwise the browser's. The dictation list gained the
  eight Indian languages.
- No new endpoint: the setting travels through the existing `/api/settings/preferences` (documented in `openapi.json`).

## Consequences

- Quality in a non-English language depends on the user's model. Sarvam and Gemini are strongest on Indian languages; the setting does not switch the model.
- The guardrail and the unrestricted-mode text are still English prompts. The model is told the rules apply in every language; the eval suite is English only, so
  a regional-language eval is a follow-up.
- Odia is supported by the voice providers but not yet offered here; it can be added to the list without other changes.
