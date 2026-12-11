'use client';

import { useSyncExternalStore } from 'react';

interface SpeechState {
  readonly speakingId: string | null;
}

let state: SpeechState = { speakingId: null };
let activeToken = 0;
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

function isSupportedClient(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

const noopSubscribe = () => () => {};

/** Stops any active Web Speech synthesis utterance across the chat thread. */
export function stopSpeech(): void {
  activeToken += 1;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (state.speakingId !== null) {
    state = { speakingId: null };
    emit();
  }
}

/** Toggles Web Speech synthesis for a specific message id. */
export function toggleSpeech(messageId: string, text: string): void {
  if (!isSupportedClient()) return;
  const wasSame = state.speakingId === messageId;
  stopSpeech();
  if (wasSame) return;

  const clean = text.trim();
  if (!clean) return;

  const token = ++activeToken;
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.lang = navigator.language || 'en-IN';
  const clearIfActive = () => {
    if (activeToken !== token) return;
    state = { speakingId: null };
    emit();
  };
  utterance.onend = clearIfActive;
  utterance.onerror = clearIfActive;

  state = { speakingId: messageId };
  emit();
  window.speechSynthesis.speak(utterance);
}

/** Shared client-side speech synthesis state so only one message plays at a time. */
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
