'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import { useEffect, useRef, useState } from 'react';
import { MAX_FEEDBACK_NOTE_CHARS, MAX_FEEDBACK_TAGS } from '@/lib/mitra-harness/feedback';
import type { FeedbackRating, FeedbackTag } from '@/lib/mitra-harness/types';
import type { MessageFeedbackDto } from './api';
import styles from './FeedbackBar.module.css';

const DOWN_REASONS: ReadonlyArray<{ readonly id: FeedbackTag; readonly label: string }> = [
  { id: 'wrong_data', label: 'Wrong data' },
  { id: 'missed_notes', label: 'Missed notes' },
  { id: 'tool_error', label: 'Tool error' },
  { id: 'too_verbose', label: 'Too long' },
  { id: 'off_topic', label: 'Off topic' },
];

interface FeedbackBarProps {
  readonly messageId: string;
  readonly copyText?: string;
  readonly speakText?: string;
  readonly speechSupported?: boolean;
  readonly speaking?: boolean;
  readonly onToggleSpeak?: () => void;
  readonly onRedo?: () => void;
  readonly initial?: MessageFeedbackDto | null;
  readonly onSubmit?: (payload: {
    messageId: string;
    rating: FeedbackRating;
    tags?: readonly FeedbackTag[];
    note?: string;
  }) => Promise<MessageFeedbackDto | null>;
}

/** Inline response actions (Copy, Listen, Redo) and feedback controls on finished Mitra replies (#478, #504). */
export function FeedbackBar({
  messageId,
  copyText,
  speakText,
  speechSupported = false,
  speaking = false,
  onToggleSpeak,
  onRedo,
  initial,
  onSubmit,
}: FeedbackBarProps) {
  const [rating, setRating] = useState<FeedbackRating | null>(initial?.rating ?? null);
  const [tags, setTags] = useState<readonly FeedbackTag[]>(initial?.tags ?? []);
  const [note, setNote] = useState(initial?.note ?? '');
  const [openReasons, setOpenReasons] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy response.');
    }
  };

  const persist = async (nextRating: FeedbackRating, nextTags: readonly FeedbackTag[], nextNote: string) => {
    if (!onSubmit) return;
    setBusy(true);
    setError(null);
    setSavedText(null);
    try {
      const saved = await onSubmit({
        messageId,
        rating: nextRating,
        tags: nextTags,
        note: nextNote.trim() || undefined,
      });
      if (!saved) {
        setError('Could not save feedback.');
        return;
      }
      setRating(saved.rating);
      setTags(saved.tags);
      setNote(saved.note ?? '');
      setSavedText('Feedback saved');
    } catch {
      setError('Could not save feedback.');
    } finally {
      setBusy(false);
    }
  };

  const handleRate = (next: FeedbackRating) => {
    if (!onSubmit) return;
    if (next === 'down') {
      if (rating === 'down') {
        setOpenReasons((o) => !o);
        return;
      }
      setRating('down');
      setOpenReasons(true);
      void persist('down', tags, note);
      return;
    }
    if (rating === 'up') return;
    setRating('up');
    setOpenReasons(false);
    setTags([]);
    void persist('up', [], '');
  };

  const toggleTag = (tag: FeedbackTag) => {
    const exists = tags.includes(tag);
    const next = exists ? tags.filter((t) => t !== tag) : [...tags, tag].slice(0, MAX_FEEDBACK_TAGS);
    setTags(next);
    void persist('down', next, note);
  };

  const canSpeak = speechSupported && Boolean(speakText?.trim()) && Boolean(onToggleSpeak);
  const showFeedback = Boolean(onSubmit && messageId);

  return (
    <div className={styles.wrap}>
      <div className={styles.bar}>
        {copyText && (
          <button
            type="button"
            className={`${styles.btn} ${copied ? styles.btnUpActive : ''}`}
            aria-label={copied ? 'Copied response' : 'Copy response'}
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 6 9 17l-5-5" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}

        {canSpeak && (
          <button
            type="button"
            className={`${styles.btn} ${speaking ? styles.btnUpActive : ''}`}
            aria-label={speaking ? 'Stop listening' : 'Listen to response'}
            aria-pressed={speaking}
            title="Read aloud using your saved voice provider, or your browser's voice."
            onClick={onToggleSpeak}
          >
            {speaking ? (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="22" y1="9" x2="16" y2="15" />
                <line x1="16" y1="9" x2="22" y2="15" />
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
            <span>{speaking ? 'Stop' : 'Listen'}</span>
          </button>
        )}

        {onRedo && (
          <button
            type="button"
            className={styles.btn}
            aria-label="Redo response"
            title="Regenerate a different response and signal you wanted a better answer"
            onClick={onRedo}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            <span>Redo</span>
          </button>
        )}

        {showFeedback && (
          <>
            <button
              type="button"
              className={`${styles.btn} ${rating === 'up' ? styles.btnUpActive : ''}`}
              aria-label="Helpful reply"
              aria-pressed={rating === 'up'}
              disabled={busy}
              onClick={() => handleRate('up')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 10v12" />
                <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
              </svg>
              <span>Helpful</span>
            </button>

            <button
              type="button"
              className={`${styles.btn} ${rating === 'down' ? styles.btnDownActive : ''}`}
              aria-label="Needs work"
              aria-pressed={rating === 'down'}
              disabled={busy}
              onClick={() => handleRate('down')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M17 14V2" />
                <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
              </svg>
              <span>Needs work</span>
            </button>
          </>
        )}

        <LiveStatus as="span" className={styles.status}>{savedText}</LiveStatus>
        {error && <span className={styles.error} role="alert">{error}</span>}
      </div>

      {showFeedback && rating === 'down' && openReasons && (
        <div className={styles.details}>
          <div className={styles.tags} role="group" aria-label="What missed the mark?">
            {DOWN_REASONS.map((r) => {
              const selected = tags.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`${styles.tag} ${selected ? styles.tagSelected : ''}`}
                  aria-pressed={selected}
                  disabled={busy}
                  onClick={() => toggleTag(r.id)}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
          <form
            className={styles.noteRow}
            onSubmit={(e) => {
              e.preventDefault();
              void persist('down', tags, note);
            }}
          >
            <input
              type="text"
              className={styles.input}
              value={note}
              maxLength={MAX_FEEDBACK_NOTE_CHARS}
              placeholder="Optional note (what should Mitra have done?)"
              aria-label="Optional feedback note"
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="submit" className={styles.save} disabled={busy}>
              Save
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
