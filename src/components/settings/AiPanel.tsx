'use client';

import { useState } from 'react';
import { AiUsageNote } from './AiUsageNote';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import type { UserAiKeyView } from '@/lib/ai/keyVaultLogic';
import { AiKeyVaultCard } from './AiKeyVaultCard';
import { ExperiencePanel } from './ExperiencePanel';
import { MemoryPanel } from './MemoryPanel';
import type { Preferences, PreferencesPatch } from '@/lib/preferences/schema';
import rowStyles from '@/app/(app)/settings/Settings.module.css';
import styles from './AiPanel.module.css';

interface AiPanelProps {
  readonly initialKeys: readonly UserAiKeyView[];
  readonly encConfigured: boolean;
  readonly prefs: Preferences;
  readonly onPrefs: (patch: PreferencesPatch) => void;
  /** Local install, or a hosted admin: the Unrestricted Mitra setting is offered (ADR 0070). */
  readonly canUnrestricted: boolean;
  /** Set when the last preference save failed; the switch has already flipped back. */
  readonly saveError?: string | null;
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={rowStyles.switch} onClick={() => onChange(!checked)} />;
}

export function AiPanel({ initialKeys, encConfigured, prefs, onPrefs, canUnrestricted, saveError = null }: AiPanelProps) {
  const [confirmingUnrestricted, setConfirmingUnrestricted] = useState(false);

  return (
    <div className={styles.root}>
      <AiKeyVaultCard initialKeys={initialKeys} encConfigured={encConfigured} />
      <AiUsageNote />

      <section className={styles.card} aria-label="What Mitra can do">
        <h3 className={styles.cardTitle}>Mitra permissions</h3>
        <p role="alert" className={rowStyles.error} hidden={!saveError}>{saveError}</p>
        <div className={rowStyles.rows}>
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Let Mitra read my platform data</p>
              <p className={rowStyles.rowHint}>Lets Mitra fetch your holdings, alerts, notes, news and stock data to ground its answers. Read-only. Turn off to make it answer without looking anything up.</p>
            </div>
            <Switch label="Let Mitra read my platform data" checked={prefs.chat.platformAccess} onChange={(v) => onPrefs({ chat: { platformAccess: v } })} />
          </div>
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Show tool activity</p>
              <p className={rowStyles.rowHint}>Small chips like &ldquo;Ran the screener&rdquo; under a reply, showing what Mitra looked up.</p>
            </div>
            <Switch label="Show tool activity" checked={prefs.chat.showToolActivity} onChange={(v) => onPrefs({ chat: { showToolActivity: v } })} />
          </div>
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Mitra memory</p>
              <p className={rowStyles.rowHint}>Lets Mitra remember what you tell it and use it in later chats. You can see, add and delete every memory below.</p>
            </div>
            <Switch label="Mitra memory" checked={prefs.chat.memory} onChange={(v) => onPrefs({ chat: { memory: v } })} />
          </div>
          <MemoryPanel enabled={prefs.chat.memory} />
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Adaptive workflow learning</p>
              <p className={rowStyles.rowHint}>Off by default. Lets Mitra learn reusable workflow, tool, and formatting habits from thumbs-down feedback, retries, or tool failures (capped at 5 reflection calls/day on your own key).</p>
            </div>
            <Switch label="Adaptive workflow learning" checked={prefs.chat.adaptiveLearning} onChange={(v) => onPrefs({ chat: { adaptiveLearning: v } })} />
          </div>
          <ExperiencePanel enabled={prefs.chat.adaptiveLearning} />
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Web search</p>
              <p className={rowStyles.rowHint}>Lets Mitra search the web and read a page when a question needs fresh facts, such as a recent result, ruling or news item, with a few searches per reply. Only public names go into a search, never your holdings or notes. Turn it off to keep every question inside MarketMitra.</p>
            </div>
            <Switch label="Web search" checked={prefs.chat.webSearch} onChange={(v) => onPrefs({ chat: { webSearch: v } })} />
          </div>
          <div className={rowStyles.row}>
            <div className={rowStyles.rowText}>
              <p className={rowStyles.rowLabel}>Rich replies</p>
              <p className={rowStyles.rowHint}>Lets Mitra and the Analyst Desk chat show a visual card, such as a portfolio snapshot or an analyst&apos;s status, built from your own data. The model only chooses to show it; it never writes the numbers.</p>
            </div>
            <Switch label="Rich replies" checked={prefs.chat.richReplies} onChange={(v) => onPrefs({ chat: { richReplies: v } })} />
          </div>
          {canUnrestricted && (
            <div className={rowStyles.row}>
              <div className={rowStyles.rowText}>
                <p className={rowStyles.rowLabel}>Unrestricted Mitra (local and admin only)</p>
                <p className={rowStyles.rowHint}>
                  Off by default. When on, Mitra may give a valuation view (undervalued, fairly valued, overvalued) and say whether the current price looks reasonable, from the data it has.
                  It is an AI opinion, not licensed advice. It is not offered to other users of the hosted site.
                </p>
              </div>
              <Switch
                label="Unrestricted Mitra"
                checked={prefs.chat.unrestricted}
                onChange={(v) => (v ? setConfirmingUnrestricted(true) : onPrefs({ chat: { unrestricted: false } }))}
              />
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={confirmingUnrestricted}
        title="Turn on unrestricted Mitra?"
        message="Mitra will be allowed to say whether a stock looks undervalued or overvalued and whether the price looks reasonable. These are AI opinions from public data, not licensed advice, and you make the decision. You can turn this off any time."
        confirmLabel="Turn on"
        onConfirm={() => {
          setConfirmingUnrestricted(false);
          onPrefs({ chat: { unrestricted: true } });
        }}
        onCancel={() => setConfirmingUnrestricted(false)}
      />
    </div>
  );
}
