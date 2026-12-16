'use client';

import { useSyncExternalStore } from 'react';
import { speechCodeFor } from '@/lib/mitra-chat/languages';
import { pickBrowserVoice } from '@/lib/speech/browserVoice';
import { chunkForSpeech, detectSpeechLanguage } from '@/lib/speech/chunk';

// Listen on a Mitra reply (#504, #560, ADR 0103). It tries a natural voice from the user's own AI key through
// /api/mitra/speech, one chunk at a time with the next chunk fetched while the current one plays, and falls back to the best
// voice installed in the browser when there is no voice key or a call fails.

const CHUNK_CHARS = 1500;
/** After "no voice key" the server is not asked again for this long, so a user without one is not delayed on every Listen. */
const NEURAL_RETRY_AFTER_MS = 60_000;

interface SpeechState {
  readonly speakingId: string | null;
}

let state: SpeechState = { speakingId: null };
let activeToken = 0;
let activeAudio: HTMLAudioElement | null = null;
let cancelPlayback: (() => void) | null = null;
let neuralBlockedUntil = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): string | null {
  return state.speakingId;
}

function getServerSnapshot(): string | null {
  return null;
}

function hasBrowserVoice(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

function isSupportedClient(): boolean {
  return hasBrowserVoice() || (typeof window !== 'undefined' && typeof Audio !== 'undefined');
}

const noopSubscribe = () => () => {};

/** Stops any active speech (natural or browser) across the chat thread. */
export function stopSpeech(): void {
  activeToken += 1;
  cancelPlayback?.();
  cancelPlayback = null;
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (hasBrowserVoice()) window.speechSynthesis.cancel();
  if (state.speakingId !== null) {
    state = { speakingId: null };
    emit();
  }
}

type Fetched = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly noVoice: boolean };

async function fetchChunk(text: string): Promise<Fetched> {
  try {
    const res = await fetch('/api/mitra/speech', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (res.status === 422) return { ok: false, noVoice: true };
    if (!res.ok) return { ok: false, noVoice: false };
    return { ok: true, url: URL.createObjectURL(await res.blob()) };
  } catch {
    return { ok: false, noVoice: false };
  }
}

function discard(pending: Promise<Fetched> | null) {
  void pending?.then((r) => {
    if (r.ok) URL.revokeObjectURL(r.url);
  });
}

function playUrl(url: string): Promise<'ended' | 'stopped' | 'error'> {
  return new Promise((resolve) => {
    const audio = new Audio(url);
    activeAudio = audio;
    cancelPlayback = () => resolve('stopped');
    audio.onended = () => resolve('ended');
    audio.onerror = () => resolve('error');
    audio.play().catch(() => resolve('error'));
  });
}

type NeuralOutcome = { readonly kind: 'done' } | { readonly kind: 'stopped' } | { readonly kind: 'fallback'; readonly from: number };

async function speakNeural(chunks: readonly string[], token: number): Promise<NeuralOutcome> {
  let pending: Promise<Fetched> = fetchChunk(chunks[0]);
  for (let i = 0; i < chunks.length; i += 1) {
    const current = await pending;
    if (activeToken !== token) {
      if (current.ok) URL.revokeObjectURL(current.url);
      return { kind: 'stopped' };
    }
    if (!current.ok) {
      if (current.noVoice) neuralBlockedUntil = Date.now() + NEURAL_RETRY_AFTER_MS;
      return { kind: 'fallback', from: i };
    }
    const upcoming = i + 1 < chunks.length ? fetchChunk(chunks[i + 1]) : null;
    if (upcoming) pending = upcoming;
    const outcome = await playUrl(current.url);
    URL.revokeObjectURL(current.url);
    if (outcome === 'stopped' || activeToken !== token) {
      discard(upcoming);
      return { kind: 'stopped' };
    }
    if (outcome === 'error') {
      discard(upcoming);
      return { kind: 'fallback', from: i };
    }
  }
  return { kind: 'done' };
}

function speakBrowser(text: string, token: number, onDone: () => void) {
  if (!hasBrowserVoice()) return onDone();
  const code = speechCodeFor(detectSpeechLanguage(text)) ?? 'en-IN';
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = code;
  const voice = pickBrowserVoice(window.speechSynthesis.getVoices(), code);
  if (voice) utterance.voice = voice as SpeechSynthesisVoice;
  const done = () => {
    if (activeToken === token) onDone();
  };
  utterance.onend = done;
  utterance.onerror = done;
  window.speechSynthesis.speak(utterance);
}

async function run(text: string, token: number) {
  const finish = () => {
    if (activeToken !== token) return;
    state = { speakingId: null };
    emit();
  };
  const chunks = chunkForSpeech(text, CHUNK_CHARS);
  let rest = chunks;
  if (typeof Audio !== 'undefined' && Date.now() >= neuralBlockedUntil && chunks.length > 0) {
    const outcome = await speakNeural(chunks, token);
    if (outcome.kind === 'stopped') return;
    if (outcome.kind === 'done') return finish();
    rest = chunks.slice(outcome.from);
  }
  if (activeToken !== token) return;
  speakBrowser(rest.join(' '), token, finish);
}

/** Toggles speech for a specific message id. */
export function toggleSpeech(messageId: string, text: string): void {
  if (!isSupportedClient()) return;
  const wasSame = state.speakingId === messageId;
  stopSpeech();
  if (wasSame) return;

  const clean = text.trim();
  if (!clean) return;

  const token = ++activeToken;
  state = { speakingId: messageId };
  emit();
  void run(clean, token);
}

/** Shared client-side speech state so only one message plays at a time. */
export function useSpeechSynthesis() {
  const supported = useSyncExternalStore(noopSubscribe, isSupportedClient, () => false);
  const speakingId = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return {
    supported,
    speakingId,
    toggle: toggleSpeech,
    stop: stopSpeech,
  };
}
