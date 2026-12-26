'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import { onRovingKeys } from '@/components/common/rovingKeys';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ProviderLogo } from '@/components/ai/ProviderLogo';
import { formatKeyStatus, type UserAiKeyView } from '@/lib/ai/keyVaultLogic';
import { AI_PROVIDER_IDS, PROVIDERS, type AiProvider } from '@/lib/ai/providerCatalog';
import { PROVIDER_LABELS } from '@/lib/ai/providers';
import { ModelPicker } from './ModelPicker';
import panelStyles from './AiPanel.module.css';
import styles from './AiKeyVaultCard.module.css';

type KeyTestState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'ok'; readonly latencyMs: number }
  | { readonly kind: 'fail'; readonly text: string };

interface AiKeyVaultCardProps {
  readonly initialKeys: readonly UserAiKeyView[];
  readonly encConfigured: boolean;
}

function formatRelativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const diffMs = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diffMs) || diffMs < 0) return null;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function AiKeyVaultCard({ initialKeys, encConfigured }: AiKeyVaultCardProps) {
  const router = useRouter();
  const [keys, setKeys] = useState<readonly UserAiKeyView[]>(initialKeys);
  const [adding, setAdding] = useState(initialKeys.length === 0);
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editApiKey, setEditApiKey] = useState('');
  const [testMap, setTestMap] = useState<Record<string, KeyTestState>>({});
  const [confirmRemove, setConfirmRemove] = useState<UserAiKeyView | null>(null);

  const activeCount = keys.filter((k) => k.status === 'active').length;

  const addKey = async () => {
    setError(null);
    if (apiKey.trim().length < 10) {
      setError('Paste your provider API key.');
      return;
    }
    setBusy('add');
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
      const body = (await res.json().catch(() => null)) as { success?: boolean; data?: UserAiKeyView; error?: string } | null;
      if (!res.ok || !body?.success || !body.data) {
        setError(body?.error ?? 'Could not save the key.');
        return;
      }
      setKeys((prev) => [...prev, body.data!]);
      setLabel('');
      setApiKey('');
      setModel('');
      setAdding(false);
      router.refresh();
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const patchKey = async (id: string, patch: Record<string, unknown>) => {
    setError(null);
    setBusy(`patch:${id}`);
    try {
      const res = await fetch(`/api/settings/ai/keys/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; data?: UserAiKeyView; error?: string } | null;
      if (!res.ok || !body?.success || !body.data) {
        setError(body?.error ?? 'Could not update the key.');
        return false;
      }
      setKeys((prev) => prev.map((k) => (k.id === id ? body.data! : k)));
      router.refresh();
      return true;
    } catch {
      setError('Could not reach the server. Try again.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const movePriority = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= keys.length) return;
    const previous = keys;
    const next = [...keys];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setKeys(next);
    setBusy(`reorder:${moved.id}`);
    try {
      const res = await fetch('/api/settings/ai/keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: next.map((k) => k.id) }),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; data?: UserAiKeyView[] } | null;
      if (!res.ok || !body?.success || !body.data) throw new Error('Could not change the order.');
      setKeys(body.data);
      router.refresh();
    } catch {
      setKeys(previous);
      setError('Could not change the key order. It was put back.');
    } finally {
      setBusy(null);
    }
  };

  const testKey = async (id: string) => {
    setTestMap((m) => ({ ...m, [id]: { kind: 'running' } }));
    try {
      const res = await fetch(`/api/settings/ai/keys/${id}/test`, { method: 'POST' });
      const body = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { latencyMs?: number; view?: UserAiKeyView | null };
      } | null;
      if (body?.data?.view) {
        setKeys((prev) => prev.map((k) => (k.id === id ? body.data!.view! : k)));
      }
      if (res.ok && body?.success && typeof body.data?.latencyMs === 'number') {
        setTestMap((m) => ({ ...m, [id]: { kind: 'ok', latencyMs: body.data!.latencyMs! } }));
      } else {
        setTestMap((m) => ({ ...m, [id]: { kind: 'fail', text: body?.error ?? 'Test failed.' } }));
      }
    } catch {
      setTestMap((m) => ({ ...m, [id]: { kind: 'fail', text: 'Could not reach the server.' } }));
    }
  };

  const removeKey = async (id: string) => {
    setConfirmRemove(null);
    setBusy(`delete:${id}`);
    try {
      const res = await fetch(`/api/settings/ai/keys/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setError('Could not remove the key. Try again.');
        return;
      }
      setKeys((prev) => {
        const remaining = prev.filter((k) => k.id !== id);
        if (remaining.length === 0) setAdding(true);
        return remaining;
      });
      router.refresh();
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (k: UserAiKeyView) => {
    if (editingId === k.id) {
      setEditingId(null);
      return;
    }
    setEditingId(k.id);
    setEditLabel(k.label);
    setEditModel(k.model ?? '');
    setEditApiKey('');
    setError(null);
  };

  const saveEdit = async (k: UserAiKeyView) => {
    const ok = await patchKey(k.id, {
      label: editLabel.trim() || k.label,
      model: editModel.trim() || null,
      ...(editApiKey.trim().length >= 10 ? { apiKey: editApiKey.trim() } : {}),
    });
    if (ok) {
      setEditingId(null);
      setEditApiKey('');
    }
  };

  return (
    <section className={panelStyles.card} aria-label="AI provider key vault">
      <div className={styles.header}>
        <div className={styles.headerText}>
          <div className={styles.summaryRow}>
            <span className={`${panelStyles.badge} ${activeCount > 0 ? panelStyles.badgeOn : panelStyles.badgeOff}`}>
              {activeCount > 0 ? `● ${activeCount} active ${activeCount === 1 ? 'key' : 'keys'}` : keys.length > 0 ? '○ No active keys' : '○ Not connected'}
            </span>
            <h2 className={panelStyles.cardTitle}>AI Provider Key Vault</h2>
          </div>
          <p className={panelStyles.statusText}>
            Add multiple keys across providers or backup keys for the same provider. Mitra routes by priority and automatically fails over on rate limits.
          </p>
        </div>

        {keys.length > 0 && (
          <button type="button" className={styles.addBtn} onClick={() => setAdding((a) => !a)}>
            {adding ? 'Close form' : '+ Add API key'}
          </button>
        )}
      </div>

      <p className={panelStyles.trust}>
        <span aria-hidden="true">🔒</span> Every key is encrypted at rest with AES-256-GCM and used only on the server. Only masked previews are ever sent to your browser.
      </p>

      {!encConfigured && (
        <p className={panelStyles.warn}>
          This deployment has no <code>SETTINGS_ENC_KEY</code>, so keys can&rsquo;t be stored here. Set <code>AI_PROVIDER</code> / <code>AI_API_KEY</code> as environment variables instead.
        </p>
      )}

      {keys.length > 0 && (
        <ul className={styles.list}>
          {keys.map((k, index) => {
            const test = testMap[k.id] ?? { kind: 'idle' };
            const lastUsed = formatRelativeTime(k.lastUsedAt);
            const isEditing = editingId === k.id;
            return (
              <li key={k.id} className={styles.keyRow}>
                <div className={styles.keyMain}>
                  <div className={styles.keyLeft}>
                    <ProviderLogo provider={k.provider} size={20} framed />
                    <div>
                      <div className={styles.keyTitleLine}>
                        <span className={styles.priorityTag}>#{index + 1}</span>
                        <span className={styles.keyLabel}>{k.label}</span>
                        <span className={`${styles.statusPill} ${styles[`status_${k.status}`]}`}>
                          <span className={styles.dot} aria-hidden="true" />
                          {formatKeyStatus(k)}
                        </span>
                      </div>
                      <p className={styles.keyMeta}>
                        <span>{PROVIDER_LABELS[k.provider]}</span>
                        <span>·</span>
                        <span>{k.model || 'default model'}</span>
                        <span>·</span>
                        <code>{k.maskedKey}</code>
                        <span>·</span>
                        <span>
                          {k.requestCountToday} {k.requestCountToday === 1 ? 'request' : 'requests'} today
                          {lastUsed ? ` · Last used ${lastUsed}` : ''}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className={styles.keyControls}>
                    <button
                      data-touch="grow"
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => void movePriority(index, -1)}
                      disabled={index === 0 || busy !== null}
                      aria-label={`Move ${k.label} up in priority`}
                      title="Move up"
                    >
                      ↑
                    </button>
                    <button
                      data-touch="grow"
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => void movePriority(index, 1)}
                      disabled={index === keys.length - 1 || busy !== null}
                      aria-label={`Move ${k.label} down in priority`}
                      title="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className={styles.smallBtn}
                      onClick={() => void patchKey(k.id, { isEnabled: !k.isEnabled })}
                      disabled={busy !== null}
                      aria-label={`${k.isEnabled ? 'Disable' : 'Enable'} ${k.label}`}
                    >
                      {k.isEnabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      className={styles.smallBtn}
                      onClick={() => void testKey(k.id)}
                      disabled={test.kind === 'running' || busy !== null}
                      aria-label={`Test ${k.label}`}
                    >
                      {test.kind === 'running' ? 'Testing…' : 'Test'}
                    </button>
                    <button type="button" className={styles.smallBtn} onClick={() => startEdit(k)} disabled={busy !== null} aria-label={`${isEditing ? 'Close' : 'Edit'} ${k.label}`}>
                      {isEditing ? 'Close' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      className={styles.smallDangerBtn}
                      onClick={() => setConfirmRemove(k)}
                      disabled={busy !== null}
                      aria-label={`Remove ${k.label}`}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <LiveStatus className={`${styles.testNote} ${styles.testOk}`}>
                  {test.kind === 'ok' ? `✓ Connection successful · ${test.latencyMs} ms` : null}
                </LiveStatus>
                {test.kind === 'fail' && (
                  <p className={`${styles.testNote} ${styles.testFail}`} role="alert">
                    ✕ {test.text}
                  </p>
                )}

                {isEditing && (
                  <div className={styles.editBox}>
                    <div className={styles.twoCol}>
                      <label className={panelStyles.field}>
                        <span className={panelStyles.label}>Label</span>
                        <input
                          className={panelStyles.input}
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          maxLength={60}
                        />
                      </label>
                      <label className={panelStyles.field}>
                        <span className={panelStyles.label}>Replace API key (optional)</span>
                        <input
                          className={panelStyles.input}
                          type="password"
                          autoComplete="new-password"
                          value={editApiKey}
                          onChange={(e) => setEditApiKey(e.target.value)}
                          placeholder="Leave blank to keep existing key"
                        />
                      </label>
                    </div>
                    <div className={panelStyles.field}>
                      <span className={panelStyles.label}>Preferred model</span>
                      <ModelPicker provider={k.provider} keyId={k.id} apiKey={editApiKey} value={editModel} onChange={setEditModel} />
                    </div>
                    <div className={panelStyles.actions}>
                      <button type="button" className={panelStyles.primary} onClick={() => void saveEdit(k)} disabled={busy !== null}>
                        {busy === `patch:${k.id}` ? 'Saving…' : 'Save changes'}
                      </button>
                      {(k.status === 'cooldown' || k.status === 'invalid') && (
                        <button
                          type="button"
                          className={panelStyles.secondary}
                          onClick={() => void patchKey(k.id, { clearCooldown: true })}
                          disabled={busy !== null}
                        >
                          Clear status flag
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {adding && (
        <div className={panelStyles.form}>
          <div className={panelStyles.field}>
            <span className={panelStyles.label}>Choose provider</span>
            <div className={styles.providerGrid} role="radiogroup" aria-label="AI provider" onKeyDown={onRovingKeys}>
              {AI_PROVIDER_IDS.map((p) => {
                const selected = p === provider;
                return (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    className={`${styles.providerOption} ${selected ? styles.providerSelected : ''}`}
                    onClick={() => {
                      setProvider(p);
                      setModel('');
                    }}
                  >
                    <ProviderLogo provider={p} size={18} />
                    <span>{PROVIDER_LABELS[p]}</span>
                  </button>
                );
              })}
            </div>
            <div className={styles.providerMeta}>
              <span>{PROVIDERS[provider].keyHint}</span>
              <a className={styles.keyLink} href={PROVIDERS[provider].keyUrl} target="_blank" rel="noopener noreferrer">
                Get {PROVIDER_LABELS[provider]} key ↗
              </a>
            </div>
          </div>

          <div className={styles.twoCol}>
            <label className={panelStyles.field}>
              <span className={panelStyles.label}>Key label (optional)</span>
              <input
                className={panelStyles.input}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={60}
                placeholder={`e.g. ${PROVIDER_LABELS[provider]} — Primary`}
              />
            </label>
            <label className={panelStyles.field}>
              <span className={panelStyles.label}>API key</span>
              <input
                className={panelStyles.input}
                type="password"
                autoComplete="new-password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Paste your provider API key"
              />
            </label>
          </div>

          <div className={panelStyles.field}>
            <span className={panelStyles.label}>Preferred model (optional)</span>
            <ModelPicker provider={provider} apiKey={apiKey} value={model} onChange={setModel} />
          </div>

          {error && (
            <p className={panelStyles.bad} role="alert">
              {error}
            </p>
          )}
          <div className={panelStyles.actions}>
            <button
              type="button"
              className={panelStyles.primary}
              onClick={() => void addKey()}
              disabled={busy !== null || !encConfigured}
            >
              {busy === 'add' ? 'Testing & saving…' : 'Test & save key'}
            </button>
          </div>
        </div>
      )}

      {!adding && error && (
        <p className={panelStyles.bad} role="alert">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={confirmRemove !== null}
        title={confirmRemove ? `Remove "${confirmRemove.label}"?` : 'Remove AI key?'}
        message="This removes the stored credential from your vault. Other saved keys remain active."
        confirmLabel="Remove key"
        busyLabel="Removing…"
        busy={confirmRemove ? busy === `delete:${confirmRemove.id}` : false}
        onConfirm={() => confirmRemove && void removeKey(confirmRemove.id)}
        onCancel={() => setConfirmRemove(null)}
      />
    </section>
  );
}
