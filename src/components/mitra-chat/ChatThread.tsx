'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Composer, type ComposerHandle, type ComposerPresence } from './Composer';
import type { MitraOrbState } from '@/components/mitra/orbState';
import { useMitraPresence } from '@/components/mitra/useMitraPresence';
import { isCardToolPart } from '@/lib/ai/a2uiToolTypes';
import { stageOf, type ActivityStage } from '@/lib/mitra-chat/toolActivity';
import { EmptyState } from './EmptyState';
import type { ChatContextState } from './useChatContext';
import type { AvailableProviderGroup } from '@/lib/ai/modelRouterLogic';
import type { StarterPrompt } from '@/lib/mitra-chat/starters';
import type { SlashCommandItem } from '@/lib/mitra-skills/slashPalette';
import { questionOfMessage } from '@/lib/mitra-chat/askUser';
import { effectiveDictationLanguage } from '@/lib/mitra-chat/languages';
import { chatStartError, resolveValidModelSelection } from '@/lib/mitra-chat/composerSend';
import { HOLDING_PROPOSAL_TOOL } from '@/lib/mitra-chat/holdingProposal';
import { SKILL_CREATE_TOOL, SKILL_UPDATE_TOOL } from '@/lib/mitra-skills/skillProposal';
import { noteCardAction } from '@/lib/mitra-chat/a2ui/notesCard';
import { MessageView, PendingReply } from './MessageView';
import { LiveStatus } from '@/components/common/LiveStatus';
import { stopSpeech } from './useSpeechSynthesis';
import type { Preferences } from '@/lib/preferences/schema';
import type { FeedbackRating, FeedbackTag } from '@/lib/mitra-harness/types';
import { chatErrorMessage, mitraApi, type ConversationDto, type MessageFeedbackDto, type UploadedFile } from './api';
import styles from './Chat.module.css';

interface ChatThreadProps {
  readonly initialConversationId: string | null;
  readonly initialMessages: readonly UIMessage[];
  readonly initialFeedback?: readonly MessageFeedbackDto[];
  readonly onConversationCreated: (conversation: ConversationDto) => void;
  /** Called after each completed reply, with the conversation id, so the rail can refresh ordering and ask for a title. */
  readonly onActivity: (conversationId: string | null) => void;
  readonly chatPrefs: Preferences['chat'];
  /** Greeting context for the empty state (first name and live-priced holdings). */
  readonly contextState: ChatContextState;
  /** Text to place in the composer on first render (not sent). */
  readonly initialDraft?: string;
  readonly slashItems: readonly SlashCommandItem[];
  readonly pinnedItems: readonly SlashCommandItem[];
  readonly injectedCommand?: { readonly command: string; readonly nonce: number } | null;
  readonly onOpenSkillsVault: () => void;
  readonly onSkillsRefresh: () => void;
  /** Mitra's current pose for the whole conversation, for the always-visible mascot in the page header. */
  readonly onOrbState?: (state: MitraOrbState) => void;
}

function readStoredModelSelection(): string {
  try {
    return window.sessionStorage.getItem('mm-mitra-model-selection') || 'auto';
  } catch {
    return 'auto';
  }
}

export function ChatThread({
  initialConversationId,
  initialMessages,
  initialFeedback = [],
  onConversationCreated,
  onActivity,
  chatPrefs,
  contextState,
  initialDraft,
  slashItems,
  pinnedItems,
  injectedCommand,
  onOpenSkillsVault,
  onSkillsRefresh,
  onOrbState,
}: ChatThreadProps) {
  // The id can appear mid-thread (a new chat creates its conversation on first send/attach),
  // so it lives on the session state object read at request time rather than in the URL.
  const [session] = useState<{ id: string | null; creating: Promise<string> | null }>(() => ({
    id: initialConversationId,
    creating: null,
  }));

  const ensureConversation = useCallback(async (): Promise<string> => {
    if (session.id) return session.id;
    session.creating ??= mitraApi.create().then((c) => {
      session.id = c.id;
      onConversationCreated(c);
      return c.id;
    });
    try {
      return await session.creating;
    } finally {
      session.creating = null;
    }
  }, [onConversationCreated, session]);

  const [modelGroups, setModelGroups] = useState<readonly AvailableProviderGroup[]>([]);
  const [modelSelection, setModelSelection] = useState<string>('auto');
  const [modelsLoadFailed, setModelsLoadFailed] = useState(false);

  useEffect(() => {
    const saved = readStoredModelSelection();
    if (saved !== 'auto') {
      void Promise.resolve().then(() => setModelSelection(saved));
    }
    mitraApi
      .models()
      .then((res) => {
        setModelGroups(res.groups);
        const valid = resolveValidModelSelection(readStoredModelSelection(), res.groups);
        setModelSelection(valid);
        if (valid === 'auto' && readStoredModelSelection() !== 'auto') {
          try {
            window.sessionStorage.setItem('mm-mitra-model-selection', 'auto');
          } catch {
            // ignore storage errors
          }
        }
      })
      // The server logs the cause; the model menu says the list is missing, and Auto still works.
      .catch(() => setModelsLoadFailed(true));
  }, []);

  const updateModelSelection = useCallback((next: string) => {
    setModelSelection(next);
    try {
      window.sessionStorage.setItem('mm-mitra-model-selection', next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const [transport] = useState(
    () =>
      new DefaultChatTransport({
        api: '/api/mitra/conversations/pending/messages',
        // Server-authoritative history: send only the newest message and the real conversation URL.
        prepareSendMessagesRequest: ({ messages, body }) => {
          const extra = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
          return {
            api: `/api/mitra/conversations/${session.id}/messages`,
            body: {
              ...extra,
              message: messages.at(-1),
              modelSelection: typeof extra.modelSelection === 'string' ? extra.modelSelection : readStoredModelSelection(),
            },
          };
        },
      })
  );

  const lastRetryBodyRef = useRef<Record<string, unknown> | null>(null);
  const [stoppedIds, setStoppedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [replyAnnouncement, setReplyAnnouncement] = useState<string | null>(null);

  const { messages, sendMessage, regenerate, stop, status, error, clearError } = useChat({
    id: initialConversationId ?? 'new-chat',
    messages: [...initialMessages],
    transport,
    onFinish: ({ isError, isAbort }) => {
      // Kept after a failure, so Retry repeats the same redo or edit.
      if (!isError) lastRetryBodyRef.current = null;
      if (!isError && !isAbort) setReplyAnnouncement('Mitra finished replying.');
      onActivity(session.id);
    },
  });
  const busy = status === 'submitted' || status === 'streaming';

  const handleStop = useCallback(() => {
    const active = messages.at(-1);
    if (active?.role === 'assistant') {
      setStoppedIds((prev) => new Set(prev).add(active.id));
    }
    setReplyAnnouncement('Reply stopped and not saved.');
    stop();
  }, [messages, stop]);

  // The mascot's pose for this conversation: what Mitra is doing, whether the user is typing or dictating,
  // a failure, the moment a reply finishes, and sleep when left alone.
  const [compose, setCompose] = useState<ComposerPresence>({ composing: false, listening: false });
  const lastMessage = messages.at(-1);
  const stage: ActivityStage | null = !busy
    ? null
    : lastMessage?.role === 'assistant'
      ? stageOf(lastMessage.parts, isCardToolPart)
      : 'thinking';
  const orbState = useMitraPresence({ stage, failed: error != null, listening: compose.listening, composing: compose.composing });
  useEffect(() => {
    onOrbState?.(orbState);
  }, [orbState, onOrbState]);
  useEffect(() => () => onOrbState?.('idle'), [onOrbState]);

  const router = useRouter();
  // A button on the notes card: Open goes to the note; Ask sends the question, but not while Mitra is already answering.
  const onCardAction = useCallback(
    (name: string, context: Record<string, unknown>) => {
      const action = noteCardAction(name, context);
      if (!action) return;
      if (action.type === 'open') router.push(action.href);
      else if (!busy) void sendMessage({ text: action.text });
    },
    [busy, router, sendMessage]
  );

  const composer = useRef<ComposerHandle>(null);
  useEffect(() => {
    if (!initialDraft) return;
    composer.current?.setDraft(initialDraft);
    composer.current?.focus();
  }, [initialDraft]);

  useEffect(() => {
    if (!injectedCommand) return;
    composer.current?.setDraft(`${injectedCommand.command} `);
    composer.current?.focus();
  }, [injectedCommand]);
  // Files can be dropped anywhere on the conversation. dragenter/leave fire for every child, so count depth.
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

  const [stuck, setStuck] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stuck) bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages, status, stuck]);

  useEffect(() => {
    return () => stopSpeech();
  }, [initialConversationId]);

  const [startError, setStartError] = useState<string | null>(null);

  const send = useCallback(
    async (text: string, files: readonly UploadedFile[]): Promise<boolean> => {
      stopSpeech();
      clearError();
      setStuck(true);
      setStartError(null);
      setReplyAnnouncement(null);
      try {
        await ensureConversation();
      } catch (e) {
        setStartError(chatStartError(e));
        return false;
      }
      lastRetryBodyRef.current = null;
      void sendMessage(
        {
          text,
          files: files.map((f) => ({ type: 'file' as const, mediaType: f.mediaType, filename: f.filename, url: f.url })),
        },
        { body: { modelSelection } }
      );
      return true;
    },
    [clearError, ensureConversation, modelSelection, sendMessage]
  );

  const handleEditLastMessage = useCallback(
    async (target: UIMessage, newText: string) => {
      if (busy) return;
      stopSpeech();
      clearError();
      setStuck(true);
      try {
        await ensureConversation();
      } catch {
        return;
      }
      const existingFiles = target.parts.filter(
        (p): p is Extract<UIMessage['parts'][number], { type: 'file' }> => p.type === 'file'
      );
      const body = { modelSelection, mode: 'edit', targetMessageId: target.id };
      lastRetryBodyRef.current = body;
      void sendMessage(
        {
          messageId: target.id,
          ...(newText ? { text: newText } : {}),
          files: existingFiles,
        },
        { body }
      );
    },
    [busy, clearError, ensureConversation, modelSelection, sendMessage]
  );

  const onStarter = useCallback(
    (card: StarterPrompt) => {
      if (card.action === 'send') {
        void send(card.prompt, []);
        return;
      }
      composer.current?.setDraft(card.prompt);
      composer.current?.focus();
      composer.current?.openFilePicker();
    },
    [send]
  );

  const [feedbackMap, setFeedbackMap] = useState<Record<string, MessageFeedbackDto>>(() =>
    Object.fromEntries(initialFeedback.map((f) => [f.messageId, f]))
  );

  const handleRedoLastReply = useCallback(
    async (target: UIMessage) => {
      if (busy || !session.id) return;
      stopSpeech();
      clearError();
      setStuck(true);
      const body = { modelSelection, mode: 'redo', targetMessageId: target.id };
      lastRetryBodyRef.current = body;
      setFeedbackMap((prev) => {
        if (!(target.id in prev)) return prev;
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      void regenerate({ messageId: target.id, body });
    },
    [busy, clearError, modelSelection, regenerate, session]
  );

  const onFeedback = useCallback(
    async (payload: {
      messageId: string;
      rating: FeedbackRating;
      tags?: readonly FeedbackTag[];
      note?: string;
    }): Promise<MessageFeedbackDto | null> => {
      const convId = session.id;
      if (!convId) return null;
      const saved = await mitraApi.sendFeedback(convId, payload);
      setFeedbackMap((prev) => ({ ...prev, [saved.messageId]: saved }));
      return saved;
    },
    [session]
  );

  const failure = error ? chatErrorMessage(error) : null;
  const last = messages.at(-1);
  const lastUserIndex = messages.findLastIndex((m) => m.role === 'user');
  const isCardConfirmation = (index: number): boolean => {
    if (index <= 0) return false;
    const prev = messages[index - 1];
    if (prev.role !== 'assistant') return false;
    return prev.parts.some(
      (p) =>
        p.type === `tool-${HOLDING_PROPOSAL_TOOL}` ||
        p.type === `tool-${SKILL_CREATE_TOOL}` ||
        p.type === `tool-${SKILL_UPDATE_TOOL}`
    );
  };

  return (
    <section
      className={styles.thread}
      aria-label="Conversation"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current += 1;
        setDropping(true);
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropping(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDropping(false);
        composer.current?.addFiles([...e.dataTransfer.files]);
      }}
    >
      {dropping && (
        <div className={styles.dropZone} aria-hidden="true">
          <p className={styles.dropTitle}>Drop to attach</p>
          <p className={styles.dropText}>Annual reports and broker PDFs, screenshots, or earnings-call recordings</p>
        </div>
      )}
      <div
        ref={scroller}
        className={styles.scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          setStuck(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
      >
        {messages.length === 0 ? (
          <EmptyState state={contextState} onPrompt={onStarter} />
        ) : (
          <div className={styles.messages}>
            {messages.map((m, i) => (
              <MessageView
                key={m.id}
                message={m}
                showToolActivity={chatPrefs.showToolActivity}
                streaming={busy && i === messages.length - 1 && m.role === 'assistant'}
                stopped={!busy && m.role === 'assistant' && stoppedIds.has(m.id)}
                canEdit={!busy && i === lastUserIndex && !isCardConfirmation(i)}
                sendOnEnter={chatPrefs.sendOnEnter}
                onEdit={(newText) => void handleEditLastMessage(m, newText)}
                onRedo={
                  !busy && i === messages.length - 1 && m.role === 'assistant'
                    ? () => void handleRedoLastReply(m)
                    : undefined
                }
                answeredQuestion={m.role === 'user' && i > 0 ? questionOfMessage(messages[i - 1].parts as { type: string; input?: unknown }[]) : null}
                onAnswer={
                  !busy && i === messages.length - 1
                    ? (text) => {
                        onSkillsRefresh();
                        void sendMessage({ text }, { body: { modelSelection } });
                      }
                    : undefined
                }
                onCardAction={onCardAction}
                feedback={feedbackMap[m.id] ?? null}
                onFeedback={onFeedback}
              />
            ))}
            {status === 'submitted' && last?.role === 'user' && <PendingReply />}
          </div>
        )}
        <div ref={bottom} />
      </div>

      {!stuck && messages.length > 0 && (
        <button
          type="button"
          className={styles.jumpBtn}
          onClick={() => {
            setStuck(true);
            bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
          }}
        >
          Jump to latest ↓
        </button>
      )}

      <LiveStatus className={styles.srOnly}>{replyAnnouncement}</LiveStatus>

      {failure && (
        <div className={styles.error} role="alert">
          <span>
            {failure.text}{' '}
            {failure.needsKey && <Link href="/settings">Open Settings</Link>}
          </span>
          {!failure.needsKey && (
            <button
              type="button"
              className={styles.retry}
              onClick={() => void regenerate({ body: lastRetryBodyRef.current ?? { modelSelection } })}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {startError && (
        <div className={styles.error} role="alert">
          <span>{startError}</span>
        </div>
      )}

      <Composer
        ref={composer}
        sendOnEnter={chatPrefs.sendOnEnter}
        dictationLanguage={effectiveDictationLanguage(chatPrefs.dictationLanguage, chatPrefs.replyLanguage)}
        busy={busy}
        disabled={false}
        modelSelection={modelSelection}
        modelGroups={modelGroups}
        modelsLoadFailed={modelsLoadFailed}
        onModelSelectionChange={updateModelSelection}
        slashItems={slashItems}
        pinnedItems={pinnedItems}
        showPinnedChips={messages.length === 0}
        onOpenSkillsVault={onOpenSkillsVault}
        ensureConversation={ensureConversation}
        onSend={send}
        onStop={handleStop}
        onPresenceChange={setCompose}
      />
      <p className={styles.disclaimer}>Mitra synthesises data; it is not investment advice.</p>
    </section>
  );
}
