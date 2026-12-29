'use client';

import { useState } from 'react';
import { useMenu } from '@/components/common/useMenu';
import { ProviderLogo, type ProviderLogoKind } from '@/components/ai/ProviderLogo';
import type { AvailableModelOption, AvailableProviderGroup } from '@/lib/ai/modelRouterLogic';
import { modelMenuNotice } from '@/lib/mitra-chat/modelMenu';
import styles from './ModelSelectorPill.module.css';

interface ModelSelectorPillProps {
  readonly value: string;
  readonly groups: readonly AvailableProviderGroup[];
  /** True when the model list could not be fetched. */
  readonly loadFailed: boolean;
  readonly disabled?: boolean;
  readonly onChange: (selectionId: string) => void;
}

function findSelectedOption(
  value: string,
  groups: readonly AvailableProviderGroup[]
): AvailableModelOption | null {
  if (!value || value === 'auto') return null;
  for (const g of groups) {
    const match = g.models.find((m) => m.selectionId === value);
    if (match) return match;
  }
  return null;
}

/** Compact composer model selector pill defaulting to Auto routing with per-provider model overrides. */
export function ModelSelectorPill({ value, groups, loadFailed, disabled, onChange }: ModelSelectorPillProps) {
  const [open, setOpen] = useState(false);
  const { rootRef, triggerRef, menuRef, close, onTriggerKeyDown, onMenuKeyDown } = useMenu({ open, onOpen: () => setOpen(true), onClose: () => setOpen(false) });

  const selected = findSelectedOption(value, groups);
  const isAuto = !selected;
  const notice = modelMenuNotice(groups.length, loadFailed);
  const activeLogo: ProviderLogoKind = selected ? selected.provider : 'auto';
  const pillText = selected ? selected.label : 'Auto';

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={triggerRef}
        onKeyDown={onTriggerKeyDown}
        type="button"
        className={styles.pill}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Model router: ${selected ? selected.label : 'Auto (Best for task)'}`}
        title={selected ? `Using ${selected.label}` : 'Auto — routes by task complexity and live key health'}
        onClick={() => setOpen((o) => !o)}
      >
        <ProviderLogo provider={activeLogo} size={14} />
        <span className={styles.pillLabel}>{pillText}</span>
        <span className={styles.caret} aria-hidden="true">▾</span>
      </button>

      {open && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} className={styles.popover} role="listbox" aria-label="Select AI model or Auto router">
          <button
            type="button"
            role="option"
            aria-selected={isAuto}
            className={`${styles.autoBtn} ${isAuto ? styles.selected : ''}`}
            onClick={() => {
              onChange('auto');
              close();
            }}
          >
            <ProviderLogo provider="auto" size={16} />
            <span className={styles.optionText}>
              <span className={styles.optionTitle}>Auto (Best for task)</span>
              <span className={styles.optionHint}>Routes by task complexity &amp; live key health</span>
            </span>
            {isAuto && <span className={styles.check} aria-hidden="true">✓</span>}
          </button>

          {notice && <p className={styles.emptyHint}>{notice}</p>}

          {groups.map((g) => (
            <div key={g.provider} className={styles.group}>
              <div className={styles.groupHeader}>
                <span>{g.label}</span>
                <span>
                  {g.activeKeyCount} {g.activeKeyCount === 1 ? 'key' : 'keys'} active
                </span>
              </div>
              {g.models.map((m) => {
                const chosen = value === m.selectionId;
                return (
                  <button
                    key={m.selectionId}
                    type="button"
                    role="option"
                    aria-selected={chosen}
                    className={`${styles.optionBtn} ${chosen ? styles.selected : ''}`}
                    onClick={() => {
                      onChange(m.selectionId);
                      close();
                    }}
                  >
                    <ProviderLogo provider={m.provider} size={15} />
                    <span className={styles.optionText}>
                      <span className={styles.optionTitle}>{m.label}</span>
                      <span className={styles.optionHint}>{m.hint}</span>
                    </span>
                    {chosen && <span className={styles.check} aria-hidden="true">✓</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
