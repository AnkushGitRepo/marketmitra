'use client';

import { useCallback, useRef, useState } from 'react';
import { applyPatch, type Preferences, type PreferencesPatch } from '@/lib/preferences/schema';
import { rollbackPatch } from '@/lib/preferences/rollbackPatch';

/**
 * Optimistic preference updates: the control flips at once and, if the save fails, only the fields that
 * save touched are restored with a message. Saves run one after another, and a response is applied only
 * when no newer save has started, so quick changes can neither undo nor overwrite each other.
 */
export function usePreferences(initial: Preferences) {
  const [prefs, setPrefs] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const latest = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const newest = useRef(0);

  const commit = useCallback((next: Preferences) => {
    latest.current = next;
    setPrefs(next);
  }, []);

  const save = useCallback(
    (patch: PreferencesPatch): Promise<void> => {
      const undo = rollbackPatch(latest.current, patch);
      const mine = ++newest.current;
      setError(null);
      setSaved(false);
      commit(applyPatch(latest.current, patch));
      const run = async () => {
        try {
          const res = await fetch('/api/settings/preferences', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          const body = (await res.json().catch(() => null)) as { data?: Preferences; error?: string } | null;
          if (!res.ok || !body?.data) throw new Error(body?.error ?? 'Could not save.');
          if (mine === newest.current) commit(body.data);
          setSaved(true);
        } catch (e) {
          commit(applyPatch(latest.current, undo));
          setError(e instanceof Error ? e.message : 'Could not save.');
        }
      };
      queue.current = queue.current.then(run);
      return queue.current;
    },
    [commit]
  );

  return { prefs, save, error, saved };
}
