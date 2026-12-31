'use client';

import { onRovingKeys } from '@/components/common/rovingKeys';
import { useState } from 'react';
import { ProviderLogo } from '@/components/ai/ProviderLogo';
import { ModelPicker } from '@/components/settings/ModelPicker';
import { formatKeyStatus, type UserAiKeyView } from '@/lib/ai/keyVaultLogic';
import { AI_PROVIDER_IDS, PROVIDERS, type AiProvider } from '@/lib/ai/providerCatalog';
import { isValidModelId, PROVIDER_LABELS } from '@/lib/ai/providers';
import type { AlertChecks } from '@/lib/analysts/keyNote';
import { KeyRoundIcon, LockIcon, TrashIcon } from './icons';
import styles from './Onboarding.module.css';

type Status =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'ok'; readonly provider: AiProvider; readonly label: string; readonly model: string | null; readonly latencyMs: number }
  | { readonly kind: 'fail'; readonly text: string };

type KeyTestState =
  | { readonly kind: 'running' }
  | { readonly kind: 'ok'; readonly latencyMs: number }
  | { readonly kind: 'fail'; readonly text: string };

interface AiStepProps {
  readonly initialKeys: readonly UserAiKeyView[];
  readonly encConfigured: boolean;
  readonly onKeysChange: (keys: readonly UserAiKeyView[]) => void;
  readonly hosted: boolean;
  readonly alerts: AlertChecks;
  /** The server's answer: with no key of their own, true means the server has one. */
  readonly hasAiKey: boolean | null;
}

/** Step 3. Adds named BYOK credentials to the user's multi-key vault (with Auto routing and Logo.dev provider badges). */
export function AiStep({ initialKeys, encConfigured, onKeysChange, hosted, alerts, hasAiKey }: AiStepProps) {
  const [keys, setKeys] = useState<readonly UserAiKeyView[]>(initialKeys);
  const [adding, setAdding] = useState(initialKeys.length === 0);
  const [provider, setProvider] = useState<AiProvider>(initialKeys[0]?.provider ?? 'gemini');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [testMap, setTestMap] = useState<Record<string, KeyTestState>>({});
  const [status, setStatus] = useState<Status>(() => {
    const primary = initialKeys.find((k) => k.isEnabled) ?? initialKeys[0];
    return primary ? { kind: 'ok', provider: primary.provider, label: primary.label, model: primary.model, latencyMs: 0 } : { kind: 'idle' };
  });

  const commitKeys = (next: readonly UserAiKeyView[]) => {
    setKeys(next);
    onKeysChange(next);
  };

  const saveAndTest = async () => {
    if (!encConfigured) {
      return setStatus({ kind: 'fail', text: 'Key storage is disabled because SETTINGS_ENC_KEY is not configured on the server.' });
    }
    if (apiKey.trim().length < 10) return setStatus({ kind: 'fail', text: 'Paste your provider API key first.' });
    if (!isValidModelId(model.trim())) {
      return setStatus({ kind: 'fail', text: 'That model ID has characters a model name cannot have. Use letters, digits and . _ : / - only.' });
    }
    setStatus({ kind: 'running' });
    try {
      const res = await fetch('/api/settings/ai/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          label: label.trim() || undefined,
          apiKey: apiKey.trim(),
          model: model.trim() || undefined,
        }),
      });
      const createdBody = (await res.json().catch(() => null)) as { success?: boolean; data?: UserAiKeyView; error?: string } | null;
      if (!res.ok || !createdBody?.success || !createdBody.data) {
        return setStatus({ kind: 'fail', text: createdBody?.error ?? 'Could not save the key.' });
      }
      const saved = createdBody.data;
      const updated = [...keys, saved];
      commitKeys(updated);
      setLabel('');
      setApiKey('');
      setModel('');
      setAdding(false);

      setTestMap((m) => ({ ...m, [saved.id]: { kind: 'running' } }));
      const testRes = await fetch(`/api/settings/ai/keys/${saved.id}/test`, { method: 'POST' });
      const testBody = (await testRes.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { latencyMs?: number; view?: UserAiKeyView | null };
      } | null;

      if (testBody?.data?.view) {
        commitKeys(updated.map((k) => (k.id === saved.id ? testBody.data!.view! : k)));
      }
      if (testRes.ok && testBody?.success) {
        const latencyMs = testBody.data?.latencyMs ?? 0;
        setTestMap((m) => ({ ...m, [saved.id]: { kind: 'ok', latencyMs } }));
        setStatus({ kind: 'ok', provider: saved.provider, label: saved.label, model: saved.model, latencyMs });
      } else {
        const reason = testBody?.error ?? 'no answer from the provider';
        setTestMap((m) => ({ ...m, [saved.id]: { kind: 'fail', text: reason } }));
        setStatus({ kind: 'fail', text: `Saved "${saved.label}", but the live test failed: ${reason}. Check the key and try again.` });
      }
    } catch {
      setStatus({ kind: 'fail', text: 'Could not reach the server. Try again.' });
    }
  };

  const testExistingKey = async (k: UserAiKeyView) => {
    setTestMap((m) => ({ ...m, [k.id]: { kind: 'running' } }));
    try {
      const res = await fetch(`/api/settings/ai/keys/${k.id}/test`, { method: 'POST' });
      const body = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { latencyMs?: number; view?: UserAiKeyView | null };
      } | null;
      if (body?.data?.view) {
        commitKeys(keys.map((item) => (item.id === k.id ? body.data!.view! : item)));
      }
      if (res.ok && body?.success && typeof body.data?.latencyMs === 'number') {
        setTestMap((m) => ({ ...m, [k.id]: { kind: 'ok', latencyMs: body.data!.latencyMs! } }));
      } else {
        setTestMap((m) => ({ ...m, [k.id]: { kind: 'fail', text: body?.error ?? 'Test failed.' } }));
      }
    } catch {
      setTestMap((m) => ({ ...m, [k.id]: { kind: 'fail', text: 'Could not reach the server.' } }));
    }
  };

  const removeKey = async (id: string) => {
    setConfirmRemoveId(null);
    setBusyId(id);
    try {
      const res = await fetch(`/api/settings/ai/keys/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setStatus({ kind: 'fail', text: 'Could not remove the key. Try again.' });
        return;
      }
      const remaining = keys.filter((k) => k.id !== id);
      commitKeys(remaining);
      if (remaining.length === 0) {
        setAdding(true);
        setStatus({ kind: 'idle' });
      }
    } catch {
      setStatus({ kind: 'fail', text: 'Could not reach the server. Try again.' });
    } finally {
      setBusyId(null);
    }
  };

  const activeInfo = PROVIDERS[provider];

  return (
    <>
      <p className={styles.eyebrow}>Step 3 of 3</p>
      <span className={`${styles.iconBadge} ${styles.tone_balanced}`} aria-hidden="true">
        <KeyRoundIcon size={20} />
      </span>
      <h1 className={styles.title}>Power your AI analysts</h1>
      <p className={styles.lead}>
        Connect one or more BYOK provider keys (e.g. a primary Gemini key plus a backup or Claude key). Mitra Chat&apos;s{' '}
        <strong>Auto</strong> router picks the best model per task and automatically fails over on <code>429</code> rate limits.
        {hosted ? ' On the hosted site, automatic analysts make at most 20 AI calls a day on your keys.' : ''}{' '}
        {hasAiKey && keys.length === 0
          ? 'This server already has an AI key, so your own is optional.'
          : `Without a key, the holdings you add are not watched by an analyst. Your portfolio, risk cards, ${alerts === 'off' ? '' : 'price alerts, '}screener and stock pages still work${alerts === 'while-running' ? ' (price alerts are checked while the app is running)' : ''}, and you can add a key later in Settings.`}
      </p>

      {!encConfigured && (
        <p className={styles.notice} role="status">
          <strong>Key storage is not active yet.</strong> Set <code>SETTINGS_ENC_KEY</code> on the server to save encrypted keys here.
        </p>
      )}

      {keys.length > 0 && (
        <div className={styles.listWrap}>
          <div className={styles.listHeader}>
            <span>
              <strong>{keys.length}</strong> saved {keys.length === 1 ? 'key' : 'keys'} in vault
            </span>
            {!adding && (
              <button type="button" className={styles.secondarySmall} onClick={() => setAdding(true)} disabled={!encConfigured}>
                + Add another key
              </button>
            )}
          </div>
          <ul className={styles.vaultList} aria-label="Saved AI provider keys">
            {keys.map((k) => {
              const test = testMap[k.id];
              const isConfirming = confirmRemoveId === k.id;
              return (
                <li key={k.id} className={styles.vaultRow}>
                  <div className={styles.vaultIdentity}>
                    <ProviderLogo provider={k.provider} size={18} framed />
                    <div className={styles.vaultMeta}>
                      <div className={styles.vaultTitleRow}>
                        <span className={styles.symbol}>{k.label}</span>
                        <span className={styles.maskedChip}>{k.maskedKey}</span>
                        <span className={`${styles.statusPill} ${styles[`keyState_${k.status}`]}`}>
                          <span className={`${styles.statusDot} ${styles[`dot_${k.status}`]}`} aria-hidden="true" />
                          {formatKeyStatus(k)}
                        </span>
                      </div>
                      <span className={styles.vaultSub}>
                        {PROVIDER_LABELS[k.provider]} · {k.model ?? `Auto (${PROVIDERS[k.provider].defaultModel})`}
                        {test?.kind === 'ok' && <span className={styles.testOkText}> · ✓ {test.latencyMs} ms</span>}
                        {test?.kind === 'fail' && <span className={styles.testFailText}> · {test.text}</span>}
                      </span>
                    </div>
                  </div>
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={styles.secondarySmall}
                      onClick={() => void testExistingKey(k)}
                      disabled={test?.kind === 'running' || busyId === k.id}
                    >
                      {test?.kind === 'running' ? 'Testing…' : 'Test'}
                    </button>
                    {isConfirming ? (
                      <span className={styles.confirm}>
                        <button
                          type="button"
                          className={styles.dangerLink}
                          onClick={() => void removeKey(k.id)}
                          disabled={busyId === k.id}
                        >
                          Remove
                        </button>
                        <button type="button" className={styles.link} onClick={() => setConfirmRemoveId(null)}>
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        data-touch="grow"
                        type="button"
                        className={styles.iconButton}
                        aria-label={`Remove ${k.label}`}
                        onClick={() => setConfirmRemoveId(k.id)}
                        disabled={busyId === k.id}
                      >
                        <TrashIcon size={16} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {adding && (
        <form
          className={styles.aiForm}
          onSubmit={(e) => {
            e.preventDefault();
            void saveAndTest();
          }}
        >
          <div className={styles.providerGrid} role="radiogroup" aria-label="AI provider" onKeyDown={onRovingKeys}>
            {AI_PROVIDER_IDS.map((p) => {
              const selected = provider === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  className={`${styles.providerPill} ${selected ? styles.providerPillActive : ''}`}
                  onClick={() => {
                    // Model IDs differ per provider, so clear any typed model selection when switching providers.
                    setProvider(p);
                    setModel('');
                  }}
                >
                  <ProviderLogo provider={p} size={16} />
                  <span>{PROVIDER_LABELS[p]}</span>
                </button>
              );
            })}
          </div>

          <div className={styles.row}>
            <div className={styles.field}>
              <input
                className={styles.input}
                type="text"
                autoComplete="off"
                aria-label="Key label"
                placeholder={`Label (e.g. ${PROVIDER_LABELS[provider]} Primary)`}
                value={label}
                maxLength={60}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <input
                className={styles.input}
                type="password"
                autoComplete="off"
                aria-label="API key"
                placeholder={`Paste ${PROVIDER_LABELS[provider]} API key`}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.row}>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <ModelPicker provider={provider} apiKey={apiKey} value={model} onChange={setModel} />
            </div>
            <button type="submit" className={styles.secondary} disabled={status.kind === 'running' || !encConfigured}>
              {status.kind === 'running' ? 'Saving & testing…' : 'Save and test key'}
            </button>
            {keys.length > 0 && (
              <button type="button" className={styles.link} onClick={() => setAdding(false)}>
                Cancel
              </button>
            )}
          </div>

          <p className={styles.providerHint}>
            {activeInfo.keyHint}{' '}
            <a className={styles.noteInline} href={activeInfo.keyUrl} target="_blank" rel="noopener noreferrer">
              Get a {PROVIDER_LABELS[provider]} key ↗
            </a>
          </p>
        </form>
      )}

      <p className={styles.secure}>
        <LockIcon size={14} /> Encrypted at rest (AES-256-GCM) and never sent back to your browser.
      </p>

      <div aria-live="polite">
        {status.kind === 'ok' && (
          <span className={`${styles.status} ${styles.statusOk}`}>
            ✓ Active in vault ({status.label} · {PROVIDER_LABELS[status.provider]}
            {status.model ? ` · ${status.model}` : ''}
            {status.latencyMs ? ` · ${status.latencyMs} ms` : ''})
          </span>
        )}
        {status.kind === 'fail' && (
          <p className={styles.error} role="alert">
            {status.text}
          </p>
        )}
      </div>
    </>
  );
}
