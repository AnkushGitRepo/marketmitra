// Size limits for speech (#560, ADR 0103). Gemini answers with 24 kHz WAV, about 48 KB per second, and a Vercel function response
// is capped at 4.5 MB (about 95 seconds), so a request stays well below that: 800 characters is roughly 50 seconds of speech.

/** The most one request to /api/mitra/speech may carry. */
export const MAX_SPEECH_CHARS = 800;
/** The size of each piece the client asks for after the first one. */
export const PLAYBACK_CHUNK_CHARS = 600;
/** The first piece is small so the voice starts quickly. */
export const FIRST_CHUNK_CHARS = 250;
