'use client';

import { useReverification } from '@clerk/nextjs';
import { useCallback, useEffect, useState } from 'react';
import type { AccountStatusView } from '@/lib/account/service';
import { postAccountAction, sendAccountAction, type AccountActionBody, type ApiResult, type PostAccountAction } from './accountRequest';

// Calls the account API from the browser (#535). Shared by the Settings panel and the deactivated-account gate.

/** For self-hosted, which has no sign-in (and no ClerkProvider). Hosted uses `useVerifiedAccountActions`. */
export function useAccountActions(post: PostAccountAction = postAccountAction) {
  const [status, setStatus] = useState<AccountStatusView | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/settings/account', { cache: 'no-store' });
        const json = (await res.json().catch(() => null)) as { success?: boolean; data?: AccountStatusView } | null;
        if (cancelled) return;
        if (res.ok && json?.success && json.data) setStatus(json.data);
        else setLoadError(true);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const send = useCallback((body: AccountActionBody): Promise<ApiResult> => sendAccountAction(post, body), [post]);

  return { status, loadError, send };
}

/** Opens Clerk's "confirm it is you" modal when the server asks for a recent sign-in, then retries (ADR 0121). */
export function useVerifiedAccountActions() {
  return useAccountActions(useReverification(postAccountAction));
}
