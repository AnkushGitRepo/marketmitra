'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { MemoryChipData } from '@/lib/mitra-chat/memory/chip';
import styles from './MemoryChip.module.css';

const LABELS: Record<MemoryChipData['action'], string> = { remembered: 'Remembered', updated: 'Updated memory', forgot: 'Forgot' };

/** Shows what Mitra just saved to (or removed from) its memory, with a one-click undo for a new memory and a link to review everything. */
export function MemoryChip({ action, id, text }: MemoryChipData) {
  const [state, setState] = useState<'saved' | 'undone' | 'failed'>('saved');
  const [busy, setBusy] = useState(false);

  const undo = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/mitra/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setState(res.ok || res.status === 404 ? 'undone' : 'failed');
    } catch {
      setState('failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.chip} data-state={state} role="status">
      <span className={styles.label}>{state === 'undone' ? 'Removed from memory' : LABELS[action]}</span>
      <span className={styles.text}>{text}</span>
      {action === 'remembered' && state === 'saved' && (
        <button type="button" className={styles.undo} onClick={undo} disabled={busy}>
          Undo
        </button>
      )}
      {state === 'failed' && <span className={styles.error}>Could not undo. Try Settings.</span>}
      <Link href="/settings?tab=ai" className={styles.manage}>
        Manage memory
      </Link>
    </div>
  );
}
