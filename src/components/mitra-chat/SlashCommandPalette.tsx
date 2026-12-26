'use client';

import type { SlashCommandItem } from '@/lib/mitra-skills/slashPalette';
import styles from './SlashCommandPalette.module.css';

interface SlashCommandPaletteProps {
  readonly skills: readonly SlashCommandItem[];
  readonly actions: readonly SlashCommandItem[];
  readonly flat: readonly SlashCommandItem[];
  readonly activeIndex: number;
  readonly onHover: (index: number) => void;
  readonly onSelect: (item: SlashCommandItem) => void;
}

/** Keyboard-navigable `/` command palette grouped by Preloaded/User Skills and Quick Actions. */
export function SlashCommandPalette({
  skills,
  actions,
  flat,
  activeIndex,
  onHover,
  onSelect,
}: SlashCommandPaletteProps) {
  const indexOf = (id: string) => flat.findIndex((i) => i.id === id);

  return (
    <div id="mitra-slash-palette" className={styles.palette} role="listbox" aria-label="Slash commands and skills">
      {flat.length === 0 ? (
        <p className={styles.empty}>No matching skill or command. Keep typing or press Esc.</p>
      ) : (
        <>
          {skills.length > 0 && (
            <div className={styles.section}>
              <p className={styles.sectionLabel}>Financial Skills</p>
              {skills.map((item) => {
                const idx = indexOf(item.id);
                const active = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    id={`mitra-slash-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`${styles.item} ${active ? styles.itemActive : ''}`}
                    onMouseEnter={() => onHover(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(item);
                    }}
                  >
                    <span className={styles.itemMain}>
                      <span className={styles.itemTop}>
                        <span className={styles.cmd}>{item.slashCommand}</span>
                        <span className={styles.name}>{item.name}</span>
                      </span>
                      <span className={styles.desc}>{item.description}</span>
                    </span>
                    <span className={styles.category}>{item.category}</span>
                  </button>
                );
              })}
            </div>
          )}

          {actions.length > 0 && (
            <div className={styles.section}>
              <p className={styles.sectionLabel}>Quick Actions</p>
              {actions.map((item) => {
                const idx = indexOf(item.id);
                const active = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    id={`mitra-slash-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`${styles.item} ${active ? styles.itemActive : ''}`}
                    onMouseEnter={() => onHover(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelect(item);
                    }}
                  >
                    <span className={styles.itemMain}>
                      <span className={styles.itemTop}>
                        <span className={styles.cmd}>{item.slashCommand}</span>
                        <span className={styles.name}>{item.name}</span>
                      </span>
                      <span className={styles.desc}>{item.description}</span>
                    </span>
                    <span className={styles.category}>{item.category}</span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
