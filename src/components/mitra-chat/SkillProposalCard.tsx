'use client';

import { useState } from 'react';
import {
  skillProposalOutcomeText,
  type SkillProposalOutput,
} from '@/lib/mitra-skills/skillProposal';
import styles from './SkillProposalCard.module.css';

interface SkillProposalCardProps {
  readonly output: Extract<SkillProposalOutput, { status: 'awaiting_confirmation' }>;
  /** Present only while the card can still be decided; without it the card is a read-only preview. */
  readonly onDecision?: (text: string) => void;
}

/** Preview card for `create_skill` / `update_skill`: requires user confirmation before persisting to MongoDB. */
export function SkillProposalCard({ output, onDecision }: SkillProposalCardProps) {
  const { mode, draft, existingVersion } = output;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showFull, setShowFull] = useState(false);
  const truncated = draft.markdownBody.length > draft.markdownPreview.length;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const url = mode === 'create' ? '/api/mitra/skills' : `/api/mitra/skills/${encodeURIComponent(draft.name)}`;
      const method = mode === 'create' ? 'POST' : 'PATCH';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(mode === 'create' ? { name: draft.name } : {}),
          description: draft.description,
          slashCommand: draft.slashCommand,
          category: draft.category,
          markdownBody: draft.markdownBody,
          changeSummary: draft.changeSummary ?? undefined,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        throw new Error(body?.error ?? 'Could not save the skill.');
      }
      onDecision?.(skillProposalOutcomeText(mode, draft.name, draft.slashCommand, 'saved'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the skill.');
      setBusy(false);
    }
  };

  return (
    <div className={styles.card} role="group" aria-label={`Skill draft: ${draft.name}`}>
      <div className={styles.head}>
        <p className={styles.title}>
          {mode === 'create' ? 'New skill draft' : `Update skill (v${existingVersion ?? 1} → v${(existingVersion ?? 1) + 1})`} ·{' '}
          <strong>{draft.name}</strong>
        </p>
        {draft.slashCommand && <span className={styles.cmd}>{draft.slashCommand}</span>}
      </div>
      <p className={styles.desc}>{draft.description}</p>
      <pre className={styles.preview}>{showFull ? draft.markdownBody : draft.markdownPreview}</pre>
      {truncated && (
        <button
          type="button"
          className={styles.toggleFull}
          onClick={() => setShowFull((v) => !v)}
        >
          {showFull ? 'Show shorter preview' : `Preview truncated — show full skill (${draft.markdownBody.length} chars)`}
        </button>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {onDecision ? (
        <div className={styles.actions}>
          <button type="button" className={styles.save} disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Saving…' : 'Save skill'}
          </button>
          <button
            type="button"
            className={styles.cancel}
            disabled={busy}
            onClick={() => onDecision(skillProposalOutcomeText(mode, draft.name, draft.slashCommand, 'cancelled'))}
          >
            Cancel
          </button>
        </div>
      ) : (
        <p className={styles.readOnlyNote}>Read-only preview</p>
      )}
    </div>
  );
}
