'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { INLINE_KEY_PROVIDER, INLINE_KEY_STEPS, checkPastedKey, saveErrorText } from '@/lib/ai/inlineKeySetup';
import { PROVIDERS } from '@/lib/ai/providerCatalog';
import styles from './InlineKeySetup.module.css';

interface InlineKeySetupProps {
  /** What the key unlocks on this card, in a sentence that follows "Add a free AI key". */
  readonly benefit: string;
  /** Called once the key is saved and passed the provider's check, for pages that hold their own state. */
  readonly onSaved?: () => void;
}

/** Adds a key right where an AI card asks for one (#654). The keys route tests it with the provider before storing it. */
export function InlineKeySetup({ benefit, onSaved }: InlineKeySetupProps) {
  const router = useRouter();
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const provider = PROVIDERS[INLINE_KEY_PROVIDER];

  const save = async () => {
    const check = checkPastedKey(pasted);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/settings/ai/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: INLINE_KEY_PROVIDER, apiKey: check.key }),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !body?.success) {
        setError(saveErrorText(body?.error));
        return;
      }
      setPasted('');
      setSaved(true);
      onSaved?.();
      router.refresh();
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (saved) {
    return (
      <p className={styles.done} role="status">
        Key saved and checked. Mitra is ready.
      </p>
    );
  }

  return (
    <div className={styles.wrap}>
      <p className={styles.lead}>
        <button type="button" data-touch="halo-y" className={styles.open} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          Add a free AI key
        </button>{' '}
        {benefit}
      </p>

      {open && (
        <div className={styles.panel}>
          <ol className={styles.steps}>
            {INLINE_KEY_STEPS.map((s, i) => (
              <li key={s}>
                {i === 0 ? (
                  <a href={provider.keyUrl} target="_blank" rel="noopener noreferrer" className={styles.link}>
                    {s}
                  </a>
                ) : (
                  s
                )}
              </li>
            ))}
          </ol>
          <p className={styles.hint}>{provider.keyHint} MarketMitra stores it encrypted and charges nothing.</p>

          <label htmlFor={inputId} className={styles.label}>
            Your {provider.label} API key
          </label>
          <div className={styles.row}>
            <input
              id={inputId}
              className={styles.input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy) void save();
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              disabled={busy}
            />
            <button type="button" className={styles.save} onClick={() => void save()} disabled={busy}>
              {busy ? 'Checking…' : 'Save and test'}
            </button>
          </div>
          {error && (
            <p id={errorId} className={styles.error} role="alert">
              {error}
            </p>
          )}
          <p className={styles.other}>
            Prefer Anthropic, OpenRouter or another provider?{' '}
            <Link href="/settings?tab=ai" className={styles.link}>
              Use Settings
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
