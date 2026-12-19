'use client';

import { useEffect, useRef, useState } from 'react';
import type { ActivityStage } from '@/lib/mitra-chat/toolActivity';
import { presenceState, type MitraOrbState } from './orbState';

export interface PresenceSignals {
  readonly stage: ActivityStage | null;
  readonly failed: boolean;
  readonly listening: boolean;
  /** The user is actively composing (box focused with text in it). */
  readonly composing: boolean;
}

/** How long the "done" pose holds after a reply finishes. */
export const DONE_HOLD_MS = 2600;
/** How long without any pointer, key or touch before Mitra falls asleep. */
export const SLEEP_AFTER_MS = 120_000;
const SLEEP_CHECK_MS = 5000;
const WAKE_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** Turns what a conversation is doing into the mascot's pose, owning the two timers the pure `presenceState`
 * cannot: the short "done" moment after a reply, and sleep after a quiet spell (or a hidden tab). */
export function useMitraPresence(signals: PresenceSignals): MitraOrbState {
  const { stage, failed, listening, composing } = signals;
  const [justDone, setJustDone] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const lastActive = useRef(0);

  // Adjust state while rendering when the work stage starts or stops (React's documented alternative to an effect).
  const working = stage !== null;
  const [wasWorking, setWasWorking] = useState(working);
  if (working !== wasWorking) {
    setWasWorking(working);
    if (working) {
      setJustDone(false);
      setAsleep(false);
    } else if (!failed) {
      setJustDone(true);
    }
  }

  useEffect(() => {
    if (!justDone) return;
    const t = setTimeout(() => setJustDone(false), DONE_HOLD_MS);
    return () => clearTimeout(t);
  }, [justDone]);

  // A reply that starts counts as activity, so the sleep clock restarts when it finishes.
  useEffect(() => {
    if (working) lastActive.current = Date.now();
  }, [working]);

  useEffect(() => {
    lastActive.current = Date.now();
    const wake = () => {
      lastActive.current = Date.now();
      setAsleep(false);
    };
    const onVisibility = () => (document.hidden ? setAsleep(true) : wake());
    for (const e of WAKE_EVENTS) window.addEventListener(e, wake, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    const timer = setInterval(() => {
      if (Date.now() - lastActive.current >= SLEEP_AFTER_MS) setAsleep(true);
    }, SLEEP_CHECK_MS);
    return () => {
      for (const e of WAKE_EVENTS) window.removeEventListener(e, wake);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(timer);
    };
  }, []);

  return presenceState({ stage, failed, listening, justDone, focused: composing, asleep });
}
