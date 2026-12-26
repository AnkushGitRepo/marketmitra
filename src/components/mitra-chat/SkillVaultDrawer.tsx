'use client';

import { useEffect, useRef, useState } from 'react';
import {
  SKILL_CATEGORIES,
  serializeSkillMarkdown,
  type MitraSkillView,
  type SkillCategory,
} from '@/lib/mitra-skills/skillFormat';
import { MAX_PINNED_COMMANDS } from '@/lib/mitra-skills/slashPalette';
import { mitraApi } from './api';
import styles from './SkillVaultDrawer.module.css';

interface SkillVaultDrawerProps {
  readonly open: boolean;
  readonly skills: readonly MitraSkillView[];
  readonly pinnedCommands: readonly string[];
  readonly onClose: () => void;
  readonly onSkillsChange: () => Promise<void>;
  readonly onTogglePin: (slashCommand: string) => void;
  readonly onUseCommand: (slashCommand: string) => void;
}

/** Slide-over Skill Vault drawer to inspect, edit, toggle, import/export `.md`, pin, or roll back SKILL.md workflows. */
export function SkillVaultDrawer({
  open,
  skills,
  pinnedCommands,
  onClose,
  onSkillsChange,
  onTogglePin,
  onUseCommand,
}: SkillVaultDrawerProps) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<MitraSkillView | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [slashCommand, setSlashCommand] = useState('');
  const [category, setCategory] = useState<SkillCategory>('Custom');
  const [description, setDescription] = useState('');
  const [markdownBody, setMarkdownBody] = useState('');
  const [changeSummary, setChangeSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpenFor, setHistoryOpenFor] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);

  // A native modal dialog keeps focus inside, closes on Esc and hands focus back to whatever opened it.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // The <dialog> stays mounted so it can be closed properly; its contents do not.
  if (!open) return <dialog ref={dialogRef} className={styles.backdrop} aria-label="Skill Vault" />;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? skills.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.slashCommand ?? '').toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q)
      )
    : skills;

  const startCreate = () => {
    setCreating(true);
    setEditing(null);
    setName('');
    setSlashCommand('/');
    setCategory('Custom');
    setDescription('');
    setMarkdownBody('# Workflow Steps\n\n1. Call `search_symbols` and `get_company_fundamentals`.\n2. Present a factual, non-advisory summary.\n');
    setChangeSummary('');
    setError(null);
  };

  const startEdit = (skill: MitraSkillView) => {
    setEditing(skill);
    setCreating(false);
    setName(skill.name);
    setSlashCommand(skill.slashCommand ?? '');
    setCategory(skill.category);
    setDescription(skill.description);
    setMarkdownBody(skill.markdownBody);
    setChangeSummary('');
    setError(null);
  };

  const cancelForm = () => {
    setCreating(false);
    setEditing(null);
    setError(null);
  };

  const submitForm = async () => {
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await mitraApi.createSkill({
          name,
          slashCommand: slashCommand.trim() || null,
          category,
          description,
          markdownBody,
        });
      } else if (editing) {
        await mitraApi.updateSkill(editing.name, {
          slashCommand: slashCommand.trim() || null,
          category,
          description,
          markdownBody,
          changeSummary: changeSummary.trim() || undefined,
        });
      }
      await onSkillsChange();
      cancelForm();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save skill.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const markdown = await file.text();
      await mitraApi.importSkillMarkdown(markdown);
      await onSkillsChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import SKILL.md file.');
    } finally {
      setBusy(false);
    }
  };

  const exportMarkdown = (skill: MitraSkillView) => {
    const content = serializeSkillMarkdown(skill);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${skill.name}.SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleEnabled = async (skill: MitraSkillView) => {
    setBusy(true);
    setError(null);
    try {
      await mitraApi.updateSkill(skill.name, { enabled: !skill.enabled });
      await onSkillsChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not toggle skill.');
    } finally {
      setBusy(false);
    }
  };

  const rollback = async (skill: MitraSkillView, version?: number) => {
    setBusy(true);
    setError(null);
    try {
      await mitraApi.rollbackSkill(skill.name, version);
      await onSkillsChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not roll back skill.');
    } finally {
      setBusy(false);
    }
  };

  const removeOrReset = async (skill: MitraSkillView) => {
    setBusy(true);
    setError(null);
    try {
      await mitraApi.deleteSkill(skill.name);
      await onSkillsChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove skill.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.backdrop}
      aria-label="Skill Vault"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className={styles.drawer}>
        <header className={styles.header}>
          <div className={styles.titleWrap}>
            <h2 className={styles.title}>Skill Vault</h2>
            <p className={styles.subtitle}>
              Open-standard <code>SKILL.md</code> workflows · {skills.filter((s) => s.enabled).length} enabled
            </p>
          </div>
          <button type="button" className={styles.closeBtn} onClick={onClose}>
            Close
          </button>
        </header>

        <div className={styles.controls}>
          <div className={styles.searchRow}>
            <input
              type="search"
              className={styles.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter skills or /commands…"
              aria-label="Filter skills"
            />
            <button type="button" className={styles.primaryBtn} onClick={startCreate} disabled={busy}>
              + New skill
            </button>
            <input
              ref={importInput}
              type="file"
              accept=".md,text/markdown"
              hidden
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => importInput.current?.click()}
              disabled={busy}
            >
              Import .md
            </button>
          </div>
        </div>

        <div className={styles.body}>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          {(creating || editing) && (
            <div className={styles.formCard}>
              <h3 className={styles.formTitle}>
                {creating ? 'Create custom SKILL.md' : `Edit ${editing?.name}`}
              </h3>
              <div className={styles.twoCol}>
                <label className={styles.field}>
                  <span>Skill name (kebab-case)</span>
                  <input
                    className={styles.input}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={!creating}
                    placeholder="e.g. margin-check"
                  />
                </label>
                <label className={styles.field}>
                  <span>Slash command</span>
                  <input
                    className={styles.input}
                    value={slashCommand}
                    onChange={(e) => setSlashCommand(e.target.value)}
                    placeholder="e.g. /margin-check"
                  />
                </label>
              </div>
              <div className={styles.twoCol}>
                <label className={styles.field}>
                  <span>Category</span>
                  <select
                    className={styles.input}
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SkillCategory)}
                  >
                    {SKILL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                {editing && (
                  <label className={styles.field}>
                    <span>Change note (optional)</span>
                    <input
                      className={styles.input}
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                      placeholder="What changed?"
                    />
                  </label>
                )}
              </div>
              <label className={styles.field}>
                <span>Description (used in prompt index)</span>
                <input
                  className={styles.input}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe when Mitra should trigger this skill"
                />
              </label>
              <label className={styles.field}>
                <span>Markdown instructions</span>
                <textarea
                  className={styles.textarea}
                  value={markdownBody}
                  onChange={(e) => setMarkdownBody(e.target.value)}
                />
              </label>
              <div className={styles.skillActions}>
                <button type="button" className={styles.primaryBtn} onClick={() => void submitForm()} disabled={busy}>
                  {busy ? 'Saving…' : 'Save skill'}
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={cancelForm} disabled={busy}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {filtered.map((skill) => {
            const isPinned = Boolean(
              skill.slashCommand &&
                pinnedCommands.some((c) => c.toLowerCase() === skill.slashCommand!.toLowerCase())
            );
            const canPinMore = isPinned || pinnedCommands.length < MAX_PINNED_COMMANDS;
            const showHistory = historyOpenFor === skill.name;

            return (
              <article key={skill.name} className={styles.skillCard}>
                <div className={styles.skillHead}>
                  <div className={styles.skillTitleLine}>
                    {skill.slashCommand && <span className={styles.cmdBadge}>{skill.slashCommand}</span>}
                    <span className={styles.skillName}>{skill.name}</span>
                    <span className={styles.tag}>{skill.category}</span>
                    <span className={styles.tag}>
                      {skill.isBuiltIn ? (skill.isCustomized ? 'Customized' : 'Built-in') : 'Custom'} · v{skill.version}
                    </span>
                  </div>
                </div>

                <p className={styles.skillDesc}>{skill.description}</p>

                <div className={styles.skillActions}>
                  {skill.slashCommand && skill.enabled && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        // Close first: closing hands focus back to the opener, and the message box must take it after.
                        dialogRef.current?.close();
                        onUseCommand(skill.slashCommand!);
                        onClose();
                      }}
                    >
                      Use
                    </button>
                  )}
                  {skill.slashCommand && skill.enabled && (
                    <button
                      type="button"
                      className={`${styles.pinBtn} ${isPinned ? styles.pinActive : ''}`}
                      disabled={!canPinMore}
                      title={canPinMore ? 'Pin to empty-chat quick chips (max 4)' : 'Max 4 pinned commands reached'}
                      onClick={() => onTogglePin(skill.slashCommand!)}
                    >
                      {isPinned ? 'Pinned' : 'Pin'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => void toggleEnabled(skill)}
                    disabled={busy}
                  >
                    {skill.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button type="button" className={styles.secondaryBtn} onClick={() => startEdit(skill)} disabled={busy}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => exportMarkdown(skill)}
                    disabled={busy}
                  >
                    Export .md
                  </button>
                  {skill.versions.length > 0 && (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => setHistoryOpenFor(showHistory ? null : skill.name)}
                    >
                      History ({skill.versions.length})
                    </button>
                  )}
                  {(!skill.isBuiltIn || skill.isCustomized) && (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() => void removeOrReset(skill)}
                      disabled={busy}
                    >
                      {skill.isBuiltIn ? 'Reset' : 'Delete'}
                    </button>
                  )}
                </div>

                {showHistory && skill.versions.length > 0 && (
                  <div className={styles.versionsBox}>
                    {skill.versions.map((v) => (
                      <div key={v.version} className={styles.versionRow}>
                        <span>
                          v{v.version} {v.changeSummary ? `· ${v.changeSummary}` : ''}
                        </span>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => void rollback(skill, v.version)}
                          disabled={busy}
                        >
                          Restore v{v.version}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </aside>
    </dialog>
  );
}
