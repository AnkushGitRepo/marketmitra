'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UIMessage } from 'ai';
import { useSearchParams } from 'next/navigation';
import { MitraOrb } from '@/components/mitra/MitraOrb';
import type { MitraOrbState } from '@/components/mitra/orbState';
import { ChatThread } from './ChatThread';
import { ConversationRail } from './ConversationRail';
import { SkillVaultDrawer } from './SkillVaultDrawer';
import { mitraApi, type ConversationDto, type MessageFeedbackDto } from './api';
import type { Preferences } from '@/lib/preferences/schema';
import type { MitraSkillView } from '@/lib/mitra-skills/skillFormat';
import {
  DEFAULT_PINNED_COMMANDS,
  MAX_PINNED_COMMANDS,
  buildSlashCommandItems,
  resolvePinnedSlashItems,
} from '@/lib/mitra-skills/slashPalette';
import { useConversations } from './useConversations';
import { useChatContext } from './useChatContext';
import { usePersistedFlag } from './usePersistedFlag';
import styles from './MitraChat.module.css';

type View =
  | { readonly kind: 'new'; readonly nonce: number }
  | { readonly kind: 'loading'; readonly id: string }
  | { readonly kind: 'ready'; readonly id: string; readonly messages: readonly UIMessage[]; readonly feedback: readonly MessageFeedbackDto[] }
  | { readonly kind: 'missing' };

/** Keeps `?c=<id>` in the address bar without a Next navigation (which would remount the live thread). */
function syncUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('c', id);
  else url.searchParams.delete('c');
  window.history.replaceState(null, '', url);
}

export function MitraChatClient({ chatPrefs }: { chatPrefs: Preferences['chat'] }) {
  const params = useSearchParams();
  const initialId = params.get('c');
  // `?q=` (e.g. from a stock page chip) pre-fills the box for a new chat. It is never sent automatically.
  const initialDraft = params.get('q')?.slice(0, 300) ?? undefined;
  const [view, setView] = useState<View>(initialId ? { kind: 'loading', id: initialId } : { kind: 'new', nonce: 0 });
  const [railOpen, setRailOpen] = useState(false);
  const conversations = useConversations();
  const contextState = useChatContext();
  const [orbState, setOrbState] = useState<MitraOrbState>('idle');
  const [railCollapsed, setRailCollapsed] = usePersistedFlag('mm-mitra-rail-collapsed');
  const nonce = useRef(1);
  // Bumped on every navigation so a slow response for an earlier choice cannot overwrite the current view.
  const navTicket = useRef(0);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [skills, setSkills] = useState<readonly MitraSkillView[]>([]);
  const [skillsDrawerOpen, setSkillsDrawerOpen] = useState(false);
  const [pinnedCommands, setPinnedCommands] = useState<readonly string[]>(DEFAULT_PINNED_COMMANDS);
  const [injectedCommand, setInjectedCommand] = useState<{ readonly command: string; readonly nonce: number } | null>(null);

  const refreshSkills = useCallback(async () => {
    try {
      const next = await mitraApi.skills();
      setSkills(next);
    } catch {
      // ignore background fetch errors
    }
  }, []);

  useEffect(() => {
    let active = true;
    mitraApi
      .skills()
      .then((next) => {
        if (active) setSkills(next);
      })
      .catch(() => undefined);
    try {
      const raw = window.localStorage.getItem('mm-mitra-pinned-commands');
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
          void Promise.resolve().then(() => {
            if (active) setPinnedCommands(parsed.slice(0, MAX_PINNED_COMMANDS));
          });
        }
      }
    } catch {
      // ignore storage errors
    }
    return () => {
      active = false;
    };
  }, []);

  const togglePinCommand = useCallback((cmd: string) => {
    setPinnedCommands((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === cmd.toLowerCase());
      const next = exists
        ? prev.filter((c) => c.toLowerCase() !== cmd.toLowerCase())
        : prev.length < MAX_PINNED_COMMANDS
          ? [...prev, cmd]
          : prev;
      try {
        window.localStorage.setItem('mm-mitra-pinned-commands', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const slashItems = useMemo(() => buildSlashCommandItems(skills), [skills]);
  const pinnedItems = useMemo(() => resolvePinnedSlashItems(slashItems, pinnedCommands), [slashItems, pinnedCommands]);

  // Promise chain (not async/await) so the state updates happen in callbacks, which is
  // what the effect below needs to stay free of synchronous setState.
  const load = useCallback((id: string) => {
    const ticket = ++navTicket.current;
    return mitraApi
      .get(id)
      .then(({ messages, feedback }) => {
        if (ticket !== navTicket.current) return;
        setView({ kind: 'ready', id, messages, feedback: feedback ?? [] });
        syncUrl(id);
      })
      .catch(() => {
        if (ticket !== navTicket.current) return;
        setView({ kind: 'missing' });
        syncUrl(null);
      });
  }, []);

  const open = useCallback(
    (id: string) => {
      setView({ kind: 'loading', id });
      setRailOpen(false);
      void load(id);
    },
    [load]
  );

  // A deep link (`?c=<id>`) starts in the `loading` view, so only the fetch runs here.
  useEffect(() => {
    if (initialId) void load(initialId);
    // Mount-only on purpose; later selection goes through `open`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startNew = useCallback(() => {
    navTicket.current += 1;
    setCreatedId(null);
    setView({ kind: 'new', nonce: nonce.current++ });
    setRailOpen(false);
    syncUrl(null);
  }, []);

  const handleCreated = useCallback(
    (c: ConversationDto) => {
      setCreatedId(c.id);
      conversations.add(c);
      syncUrl(c.id);
    },
    // `add` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversations.add]
  );

  // Ids already asked for a generated title (#341); the server ignores a chat that has one, this just avoids repeat calls.
  const titleRequested = useRef(new Set<string>());
  const handleActivity = useCallback(
    (id: string | null) => {
      void conversations.refresh();
      if (!id || titleRequested.current.has(id)) return;
      titleRequested.current.add(id);
      mitraApi
        .generateTitle(id)
        .then((updated) => {
          // Still the automatic title: there was no answer yet, so ask again after the next reply.
          if (updated.titleSource === 'auto') titleRequested.current.delete(id);
          conversations.replace(updated);
        })
        .catch(() => titleRequested.current.delete(id));
    },
    // `refresh` changes with the search text; `replace` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversations.refresh, conversations.replace]
  );

  const activeId = view.kind === 'ready' || view.kind === 'loading' ? view.id : view.kind === 'new' ? createdId : null;
  const activeTitle = conversations.items.find((c) => c.id === activeId)?.title ?? 'New chat';

  const handleDelete = async (id: string) => {
    await conversations.remove(id);
    if (id === activeId) startNew();
  };

  return (
    <div
      className={`${styles.shell} ${railCollapsed ? styles.shellCollapsed : ''} ${railCollapsed === null ? styles.shellPending : ''}`}
      data-fill-viewport
      onKeyDown={(e) => {
        if (e.key === 'Escape' && railOpen) {
          setRailOpen(false);
        }
      }}
    >
      <h1 className={styles.srOnly}>Mitra chat</h1>
      {railOpen && (
        <button
          type="button"
          className={styles.railScrim}
          aria-label="Close chat history"
          onClick={() => setRailOpen(false)}
        />
      )}
      <aside id="mitra-chat-rail" className={`${styles.rail} ${railOpen ? styles.railOpen : ''}`}>
        <ConversationRail
          items={conversations.items}
          activeId={activeId}
          loading={conversations.loading}
          error={conversations.error}
          query={conversations.query}
          onQuery={conversations.setQuery}
          onSelect={open}
          onNew={startNew}
          onRename={conversations.rename}
          onDelete={handleDelete}
        />
      </aside>

      <div className={styles.main}>
        <header className={styles.bar}>
          <button
            type="button"
            className={styles.railToggle}
            onClick={() => setRailOpen((o) => !o)}
            aria-expanded={railOpen}
            aria-controls="mitra-chat-rail"
          >
            {railOpen ? 'Close' : 'History'}
          </button>
          <button
            data-touch="grow"
            type="button"
            className={styles.collapseBtn}
            onClick={() => setRailCollapsed(!railCollapsed)}
            aria-expanded={!railCollapsed}
            aria-controls="mitra-chat-rail"
            aria-label={railCollapsed ? 'Show chat list' : 'Hide chat list'}
            title={railCollapsed ? 'Show chat list' : 'Hide chat list'}
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <rect x="2.5" y="3.5" width="15" height="13" rx="3" stroke="currentColor" strokeWidth="1.6" />
              <path d="M8 3.5v13" stroke="currentColor" strokeWidth="1.6" />
              {!railCollapsed && <rect x="3.6" y="4.6" width="3.3" height="10.8" rx="1.4" fill="currentColor" opacity="0.25" />}
            </svg>
          </button>
          <span className={styles.barOrb}>
            <MitraOrb state={orbState} size={30} />
          </span>
          <span className={styles.barTitle}>{activeTitle}</span>
          <button
            type="button"
            className={styles.skillsBtn}
            onClick={() => setSkillsDrawerOpen(true)}
            aria-label={`Skills (${skills.filter((s) => s.enabled).length}) — open Skill Vault`}
          >
            <span>Skills</span>
            <span>({skills.filter((s) => s.enabled).length})</span>
          </button>
        </header>
        {view.kind === 'loading' && <p className={styles.status}>Loading conversation…</p>}
        {view.kind === 'missing' && (
          <div className={styles.status}>
            <p>That conversation no longer exists.</p>
            <button type="button" className={styles.linkButton} onClick={startNew}>
              Start a new chat
            </button>
          </div>
        )}
        {view.kind === 'new' && (
          <ChatThread
            key={`new-${view.nonce}`}
            initialConversationId={null}
            initialMessages={[]}
            initialDraft={initialDraft}
            onConversationCreated={handleCreated}
            onActivity={handleActivity}
            chatPrefs={chatPrefs}
            contextState={contextState}
            slashItems={slashItems}
            pinnedItems={pinnedItems}
            injectedCommand={injectedCommand}
            onOpenSkillsVault={() => setSkillsDrawerOpen(true)}
            onSkillsRefresh={() => void refreshSkills()}
            onOrbState={setOrbState}
          />
        )}
        {view.kind === 'ready' && (
          <ChatThread
            key={view.id}
            initialConversationId={view.id}
            initialMessages={view.messages}
            initialFeedback={view.feedback}
            onConversationCreated={handleCreated}
            onActivity={handleActivity}
            chatPrefs={chatPrefs}
            contextState={contextState}
            slashItems={slashItems}
            pinnedItems={pinnedItems}
            injectedCommand={injectedCommand}
            onOpenSkillsVault={() => setSkillsDrawerOpen(true)}
            onSkillsRefresh={() => void refreshSkills()}
            onOrbState={setOrbState}
          />
        )}
      </div>

      <SkillVaultDrawer
        open={skillsDrawerOpen}
        skills={skills}
        pinnedCommands={pinnedCommands}
        onClose={() => setSkillsDrawerOpen(false)}
        onSkillsChange={refreshSkills}
        onTogglePin={togglePinCommand}
        onUseCommand={(command) => setInjectedCommand({ command, nonce: Date.now() })}
      />
    </div>
  );
}
