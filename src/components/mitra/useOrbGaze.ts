'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { gazeVector, type GazePoint } from './orbGaze';

interface Subscriber {
  readonly el: HTMLElement;
  visible: boolean;
}

/* One shared pointer listener for every orb on the page (a long chat has many),
 * created with the first subscriber and removed with the last. Orbs scrolled
 * out of view are skipped, so cost follows what is on screen, not the page. */
const subscribers = new Set<Subscriber>();
let pointer: GazePoint | null = null;
let frame = 0;

function apply() {
  frame = 0;
  for (const s of subscribers) {
    if (!s.visible) continue;
    const v = gazeVector(pointer, s.el.getBoundingClientRect());
    s.el.style.setProperty('--lx', v.x.toFixed(3));
    s.el.style.setProperty('--ly', v.y.toFixed(3));
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(apply);
}

function onMove(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY };
  schedule();
}

function onLeave() {
  pointer = null;
  schedule();
}

function subscribe(sub: Subscriber): () => void {
  if (subscribers.size === 0) {
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
  }
  subscribers.add(sub);
  // A late-mounting orb should look where the pointer already is, not wait for the next move.
  schedule();
  return () => {
    subscribers.delete(sub);
    if (subscribers.size === 0) {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

/** Points an orb's eyes at the pointer by writing `--lx` / `--ly` on the element.
 * It writes to the DOM, not React state, so a moving pointer re-renders nothing.
 * Does nothing under `prefers-reduced-motion`. */
export function useOrbGaze(enabled: boolean): RefObject<HTMLSpanElement | null> {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const sub: Subscriber = { el, visible: true };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) sub.visible = entry.isIntersecting;
    });
    observer.observe(el);
    const unsubscribe = subscribe(sub);
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [enabled]);

  return ref;
}
