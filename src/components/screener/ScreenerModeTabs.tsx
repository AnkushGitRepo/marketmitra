'use client';

import { onRovingKeys } from '@/components/common/rovingKeys';
import styles from './ScreenerModeTabs.module.css';

export type ScreenerMode = 'fundamentals' | 'sip';

interface ScreenerModeTabsProps {
  readonly mode: ScreenerMode;
  readonly onChange: (mode: ScreenerMode) => void;
}

/** Top-level mode switch inside `/screener`: Fundamentals screener vs Historical SIP Returns. */
export function ScreenerModeTabs({ mode, onChange }: ScreenerModeTabsProps) {
  return (
    <div className={styles.wrap} role="tablist" aria-label="Screener mode" onKeyDown={onRovingKeys}>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'fundamentals'}
        tabIndex={mode === 'fundamentals' ? 0 : -1}
        className={`${styles.tab} ${mode === 'fundamentals' ? styles.active : ''}`}
        onClick={() => onChange('fundamentals')}
      >
        Fundamentals
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'sip'}
        tabIndex={mode === 'sip' ? 0 : -1}
        className={`${styles.tab} ${mode === 'sip' ? styles.active : ''}`}
        onClick={() => onChange('sip')}
      >
        SIP Returns
      </button>
    </div>
  );
}
