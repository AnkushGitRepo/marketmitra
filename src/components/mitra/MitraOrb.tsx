'use client';

import type { CSSProperties } from 'react';
import styles from './MitraOrb.module.css';
import type { MitraOrbState } from './orbState';
import { useOrbGaze } from './useOrbGaze';

export type { MitraOrbState } from './orbState';

interface MitraOrbProps {
  state?: MitraOrbState;
  /** Diameter in px. Everything inside scales from it. */
  size?: number;
  /** Set when the orb is the only thing conveying the state (no text beside it). */
  label?: string;
  className?: string;
  /** Eyes follow the pointer and the body leans toward it. On by default. */
  track?: boolean;
}

/** Below this diameter the outer glow is dropped for a crisp edge. */
const SMALL_SIZE_PX = 28;

const BURST_PARTICLES = [0, 1, 2, 3, 4] as const;

/** Mitra's soft orb mascot: a brand-teal gradient sphere with two eyes that follow the
 * pointer, and one calm animation per state. This is the only Mitra mascot: every
 * page renders it from here, never a redrawn copy. Decorative by default
 * (`aria-hidden`); pass `label` to expose it as an image. Motion is pure CSS and switches off under
 * `prefers-reduced-motion`, leaving a static pose per state. */
export function MitraOrb({ state = 'idle', size = 48, label, className, track = true }: MitraOrbProps) {
  const rootRef = useOrbGaze(track);
  const rootClass = [styles.root, styles[state], size < SMALL_SIZE_PX && styles.small, className].filter(Boolean).join(' ');
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };

  return (
    <span ref={rootRef} className={rootClass} style={{ '--orb-size': `${size}px` } as CSSProperties} data-state={state} {...a11y}>
      <span className={styles.fx}>
        <span className={styles.ripple} />
        <span className={styles.ripple} />
        <span className={styles.arc} />
        <span className={styles.burst}>{BURST_PARTICLES.map((n) => <i key={n} />)}</span>
        <span className={styles.dots}><i /><i /><i /></span>
        <span className={styles.zzz}><i>z</i><i>z</i><i>z</i></span>
      </span>
      <span className={styles.body}>
        <span className={styles.orb}>
          <span className={styles.grain} />
          <span className={styles.shine} />
          <span className={styles.shade} />
          <span className={styles.sweep} />
          <span className={styles.typing}><i /><i /><i /></span>
          <span className={styles.gaze}>
            <span className={styles.eyes}>
              <i className={styles.eye} />
              <i className={styles.eye} />
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}
