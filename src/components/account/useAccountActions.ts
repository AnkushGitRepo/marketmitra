'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AccountStatusView } from '@/lib/account/service';

// Calls the account API from the browser (#535). Shared by the Settings panel and the deactivated-account gate.

export type AccountActionBody =
  | { action: 'deactivate' }
  | { action: 'reactivate' }
  | { action: 'schedule_deletion'; confirm: string }
  | { action: 'delete_now'; confirm: string };

interface ApiResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly data?: { status?: string; erased?: number };
}

export function useAccountActions() {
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

  const send = useCallback(async (body: AccountActionBody): Promise<ApiResult> => {
    try {
      const res = await fetch('/api/settings/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: ApiResult['data'] } | null;
      if (res.ok && json?.success) return { ok: true, data: json.data };
      return { ok: false, error: json?.error ?? 'That did not work. Please try again.' };
    } catch {
      return { ok: false, error: 'Could not reach the server. Please try again.' };
    }
  }, []);

  return { status, loadError, send };
}
