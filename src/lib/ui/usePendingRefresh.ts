'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';

/**
 * `router.refresh()` that reports when it has finished. Wrapping it in a transition keeps `refreshing` true until
 * the server page has re-rendered with the new data, so a save control can stay disabled and say "Saving…"
 * instead of showing the old value for seconds (#530).
 */
export function usePendingRefresh(): { readonly refreshing: boolean; readonly refresh: () => void } {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);
  return { refreshing, refresh };
}
