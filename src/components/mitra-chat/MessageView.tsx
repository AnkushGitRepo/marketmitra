'use client';

import { useState, type KeyboardEvent } from 'react';
import dynamic from 'next/dynamic';
import type { UIMessage } from 'ai';
import { MarkdownLite } from '@/components/MarkdownLite';
import { ProviderLogo } from '@/components/ai/ProviderLogo';
import { MitraOrb } from '@/components/mitra/MitraOrb';
import { orbStateForChat, orbStateForStage } from '@/components/mitra/orbState';
import type { RoutedTurnMetadata } from '@/lib/ai/modelRouterLogic';
import { ASK_USER_TOOL, parseAskUserInput, visibleAnswer } from '@/lib/mitra-chat/askUser';
import { isCardToolPart, type CardToolOutput } from '@/lib/ai/a2uiToolTypes';
import { HOLDING_PROPOSAL_TOOL, parseProposalPart } from '@/lib/mitra-chat/holdingProposal';
import { splitFollowUps } from '@/lib/mitra-chat/followUps';
import { MAX_MESSAGE_CHARS } from '@/lib/mitra-chat/limits';
import { isImeComposing } from '@/lib/mitra-chat/composerSend';
import { editableUserText, extractCopyableResponse, extractSpeakableResponse } from '@/lib/mitra-chat/responseText';
import { AskUserCard } from './AskUserCard';
import { FollowUpChips } from './FollowUpChips';
import { HoldingProposalCard } from './HoldingProposalCard';
import { MemoryChip } from './MemoryChip';
import { SkillProposalCard } from './SkillProposalCard';
import { parseSkillProposalPart, SKILL_CREATE_TOOL, SKILL_UPDATE_TOOL } from '@/lib/mitra-skills/skillProposal';
import { FORGET_TOOL, REMEMBER_TOOL } from '@/lib/mitra-chat/memory/names';
import { AttachmentView } from './AttachmentView';
import { StageLine, ToolActivity } from './ToolActivity';
import { FeedbackBar } from './FeedbackBar';
import { useSpeechSynthesis } from './useSpeechSynthesis';
import { isActivityPart, stageOf, stageText, toolName } from '@/lib/mitra-chat/toolActivity';
import { clientVerifyNotice } from '@/lib/mitra-harness/verify';
import type { FeedbackRating, FeedbackTag } from '@/lib/mitra-harness/types';
import type { MessageFeedbackDto } from './api';
import feedbackStyles from './FeedbackBar.module.css';
import styles from './Chat.module.css';

// Loaded on demand: only a reply that carries a card pays for the A2UI renderer.
const A2uiView = dynamic(() => import('./A2uiView'), { ssr: false });

type Part = UIMessage['parts'][number];

/** Navigation tools return `{ to: '/dashboard/...' }`; surface it as a link, never auto-navigate mid-conversation. */
function navTarget(part: Part): string | null {
  const output = (part as { output?: unknown }).output;
  const to = output && typeof output === 'object' ? (output as { to?: unknown }).to : null;
  return typeof to === 'string' && to.startsWith('/dashboard') ? to : null;
}

interface PartViewProps {
  readonly part: Part;
  readonly role: UIMessage['role'];
  /** True on the last text part of a reply that is still streaming: it ends in a blinking cursor. */
  readonly cursor?: boolean;
  /** Set only on the newest message while idle: the question and holding cards are then answerable. Otherwise they are read-only. */
  readonly onAnswer?: (text: string) => void;
  /** The question on the card this user message answers, so the bubble can show just the answer. */
  readonly answeredQuestion?: string | null;
  /** A button on a card was pressed (the notes card's Open and Ask). */
  readonly onCardAction?: (name: string, context: Record<string, unknown>) => void;
}

function PartView({ part, role, cursor, onAnswer, answeredQuestion, onCardAction }: PartViewProps) {
  if (part.type === 'text') {
    return role === 'user' ? (
      <p className={styles.userText}>{visibleAnswer(part.text, answeredQuestion ?? null)}</p>
    ) : (
      <>
        <MarkdownLite text={splitFollowUps(part.text).body} className={cursor ? `${styles.markdown} ${styles.cursor}` : styles.markdown} />
        {/* Only the newest reply, once it is done, offers its chips; an older one would be a stale suggestion. */}
        {onAnswer && <FollowUpChips suggestions={splitFollowUps(part.text).suggestions} onPick={onAnswer} />}
      </>
    );
  }
  if (part.type === 'file') return <AttachmentView url={part.url} mediaType={part.mediaType} filename={part.filename} />;
  if (part.type === `tool-${ASK_USER_TOOL}`) {
    const question = parseAskUserInput((part as { input?: unknown }).input);
    return question ? <AskUserCard question={question} onAnswer={onAnswer} /> : null;
  }
  if (part.type === `tool-${HOLDING_PROPOSAL_TOOL}`) {
    const parsed = parseProposalPart(part as { input?: unknown; output?: unknown });
    return parsed ? <HoldingProposalCard proposal={parsed.proposal} output={parsed.output} onDecision={onAnswer} /> : null;
  }
  if (part.type === `tool-${SKILL_CREATE_TOOL}` || part.type === `tool-${SKILL_UPDATE_TOOL}`) {
    const staged = parseSkillProposalPart(part as { type: string; output?: unknown });
    return staged ? <SkillProposalCard output={staged} onDecision={onAnswer} /> : null;
  }
  if (part.type === `tool-${REMEMBER_TOOL}` || part.type === `tool-${FORGET_TOOL}`) {
    // A memory saved or removed in this reply: shown as a chip (with Undo for a save). A refused save shows nothing; the reply says why.
    const out = (part as { output?: { saved?: boolean; forgotten?: boolean; id?: unknown; text?: unknown } }).output;
    const done = part.type === `tool-${REMEMBER_TOOL}` ? out?.saved === true : out?.forgotten === true;
    return done && typeof out?.id === 'string' && typeof out.text === 'string' ? <MemoryChip action={part.type === `tool-${REMEMBER_TOOL}` ? 'remembered' : 'forgot'} id={out.id} text={out.text} /> : null;
  }
  if (isCardToolPart(part.type)) {
    const output = (part as { output?: Partial<CardToolOutput> }).output;
    return output?.shown && Array.isArray(output.messages) ? <A2uiView messages={output.messages} onAction={onCardAction} /> : null;
  }
  return null;
}

export function MessageView({
  message,
  streaming,
  stopped = false,
  showToolActivity = true,
  canEdit = false,
  sendOnEnter = true,
  onEdit,
  onRedo,
  onAnswer,
  answeredQuestion,
  onCardAction,
  feedback,
  onFeedback,
}: {
  message: UIMessage;
  streaming: boolean;
  stopped?: boolean;
  showToolActivity?: boolean;
  canEdit?: boolean;
  sendOnEnter?: boolean;
  onEdit?: (newText: string) => void;
  onRedo?: () => void;
  onAnswer?: (text: string) => void;
  answeredQuestion?: string | null;
  onCardAction?: (name: string, context: Record<string, unknown>) => void;
  feedback?: MessageFeedbackDto | null;
  onFeedback?: (payload: {
    messageId: string;
    rating: FeedbackRating;
    tags?: readonly FeedbackTag[];
    note?: string;
  }) => Promise<MessageFeedbackDto | null>;
}) {
  const isUser = message.role === 'user';
  const files = message.parts.filter((p) => p.type === 'file');
  const rest = message.parts.filter((p) => p.type !== 'file' && !(!isUser && isActivityPart(p.type, isCardToolPart)));
  const hasActivity = !isUser && message.parts.some((p) => isActivityPart(p.type, isCardToolPart));
  const lastTextIndex = rest.findLastIndex((p) => p.type === 'text' && p.text.length > 0);
  // A navigation tool's page is linked from the opened list, never followed on its own.
  const targets: Record<string, string> = {};
  for (const p of message.parts) {
    const to = p.type.startsWith('tool-') ? navTarget(p) : null;
    if (to) targets[toolName(p.type)] = to;
  }
  const showStage = !isUser && streaming && stageOf(message.parts, isCardToolPart) !== 'writing';
  const verifyNotice = !isUser ? clientVerifyNotice(message.parts, streaming) : null;
  const hasVisibleReply = !isUser && !streaming && rest.some((p) => (p.type === 'text' && p.text.trim().length > 0) || isCardToolPart(p.type));
  const routed = !isUser ? (message.metadata as { routed?: RoutedTurnMetadata } | undefined)?.routed : undefined;

  const speech = useSpeechSynthesis();
  const copyText = !isUser && !streaming ? extractCopyableResponse(message) : '';
  const speakText = !isUser && !streaming ? extractSpeakableResponse(message) : '';
  const showActionBar =
    hasVisibleReply &&
    (stopped
      ? Boolean(onRedo)
      : Boolean(copyText || (speech.supported && speakText) || onRedo || (onFeedback && message.id)));

  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');

  const beginEdit = () => {
    setEditDraft(editableUserText(message));
    setEditing(true);
  };

  const canSaveEdit = editDraft.trim().length > 0 || files.length > 0;
  const submitEdit = () => {
    if (!canSaveEdit || !onEdit) return;
    setEditing(false);
    onEdit(editDraft.trim());
  };

  const onEditKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditing(false);
      return;
    }
    const modifier = e.metaKey || e.ctrlKey;
    const wantsSend = sendOnEnter ? !e.shiftKey : modifier;
    if (e.key === 'Enter' && wantsSend && !isImeComposing(e.nativeEvent)) {
      e.preventDefault();
      submitEdit();
    }
  };

  if (isUser) {
    return (
      <article className={`${styles.message} ${styles.messageUser}`} aria-label="You">
        <div className={styles.userCol}>
          {editing ? (
            <form
              className={styles.editForm}
              onSubmit={(e) => {
                e.preventDefault();
                submitEdit();
              }}
            >
              {files.length > 0 && (
                <div className={styles.attachments}>
                  {files.map((p, i) => (
                    <PartView key={i} part={p} role={message.role} />
                  ))}
                </div>
              )}
              <textarea
                className={styles.editTextarea}
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={onEditKeyDown}
                maxLength={MAX_MESSAGE_CHARS}
                rows={3}
                aria-label="Edit your last message"
                autoFocus
              />
              <div className={styles.editControls}>
                <button type="button" className={styles.editCancel} onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button type="submit" className={styles.editSave} disabled={!canSaveEdit}>
                  Save &amp; send
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className={styles.bubble}>
                {files.length > 0 && (
                  <div className={styles.attachments}>
                    {files.map((p, i) => (
                      <PartView key={i} part={p} role={message.role} />
                    ))}
                  </div>
                )}
                {rest.map((p, i) => (
                  <PartView key={i} part={p} role={message.role} answeredQuestion={answeredQuestion} />
                ))}
              </div>
              {canEdit && onEdit && (
                <div className={styles.userActions}>
                  <button
                    type="button"
                    className={styles.editBtn}
                    onClick={beginEdit}
                    aria-label="Edit last message"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
                    </svg>
                    <span>Edit</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </article>
    );
  }

  return (
    <article className={`${styles.message} ${styles.messageAssistant}`} aria-label="Mitra">
      <span className={styles.avatar} aria-hidden="true">
        <MitraOrb state={orbStateForChat(streaming, streaming ? stageOf(message.parts, isCardToolPart) : null)} size={28} />
      </span>
      <div className={styles.bubble}>
        {routed && (
          <div className={styles.routedHeader} title={routed.failedOverFrom ? `Failed over from ${routed.failedOverFrom}` : routed.keyLabel}>
            <ProviderLogo provider={routed.provider} size={13} />
            <span>
              {routed.isAuto ? `Routed to ${routed.modelLabel} · ${routed.intentLabel}` : routed.modelLabel}
              {routed.failedOverFrom ? ' · failover' : ''}
            </span>
          </div>
        )}
        {files.length > 0 && (
          <div className={styles.attachments}>
            {files.map((p, i) => (
              <PartView key={i} part={p} role={message.role} />
            ))}
          </div>
        )}
        {(hasActivity || showStage) && <ToolActivity parts={message.parts} streaming={streaming} showTools={showToolActivity} targets={targets} />}
        {rest.map((p, i) => (
          <PartView key={i} part={p} role={message.role} cursor={streaming && i === lastTextIndex} onAnswer={onAnswer} answeredQuestion={answeredQuestion} onCardAction={onCardAction} />
        ))}
        {stopped && (
          <p className={styles.stoppedNote} role="status">
            Stopped — not saved
          </p>
        )}
        {verifyNotice && !stopped && (
          <p className={feedbackStyles.notice} role="status">
            {verifyNotice}
          </p>
        )}
        {showActionBar && (
          <FeedbackBar
            messageId={message.id}
            copyText={stopped ? undefined : copyText}
            speakText={stopped ? undefined : speakText}
            speechSupported={!stopped && speech.supported}
            speaking={speech.speakingId === message.id}
            onToggleSpeak={() => speech.toggle(message.id, speakText)}
            onRedo={onRedo}
            initial={stopped ? undefined : feedback}
            onSubmit={stopped ? undefined : onFeedback}
          />
        )}
      </div>
    </article>
  );
}

/** The placeholder reply shown between sending and the first part arriving. */
export function PendingReply() {
  return (
    <article className={`${styles.message} ${styles.messageAssistant}`} aria-label="Mitra">
      <span className={styles.avatar} aria-hidden="true">
        <MitraOrb state={orbStateForStage('thinking')} size={28} />
      </span>
      <div className={styles.bubble}>
        <StageLine text={stageText('thinking', [], isCardToolPart)} />
      </div>
    </article>
  );
}
