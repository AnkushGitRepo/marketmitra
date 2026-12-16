'use client';

import { useEffect, useState } from 'react';
import styles from './AiPanel.module.css';

interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

/** The user's own model usage, as counted by the app. */
export function AiUsageNote() {
  const [text, setText] = useState('Loading your usage…');

  useEffect(() => {
    let live = true;
    fetch('/api/settings/usage', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json: { success: boolean; data: Usage | null }) => {
        if (!live) return;
        const u = json.success ? json.data : null;
        setText(
          u
            ? `Last 30 days on your keys: ${u.calls.toLocaleString('en-IN')} model calls, ${u.inputTokens.toLocaleString('en-IN')} tokens in, ${u.outputTokens.toLocaleString('en-IN')} tokens out. Your provider’s bill is the authoritative figure.`
            : 'Your usage could not be loaded.'
        );
      })
      .catch(() => live && setText('Your usage could not be loaded.'));
    return () => {
      live = false;
    };
  }, []);

  return <p className={styles.usage}>{text}</p>;
}
