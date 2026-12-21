'use client';

import { useState } from 'react';

/** "Send test email": delivers today's preview (or a short test note) to the user's own address. Shared by the settings popover and the memo drawer. */
export function useTestEmail(): { sending: boolean; message: string | null; send: () => Promise<void> } {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const send = async () => {
    setSending(true);
    setMessage(null);
    try {
      const res = await fetch('/api/analysts/dispatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'test' }) });
      const json = (await res.json().catch(() => null)) as { data?: { message?: string }; error?: string } | null;
      setMessage(json?.data?.message ?? json?.error ?? 'Could not send the test.');
    } catch {
      setMessage('Could not reach the server. Try again.');
    } finally {
      setSending(false);
    }
  };
  return { sending, message, send };
}
