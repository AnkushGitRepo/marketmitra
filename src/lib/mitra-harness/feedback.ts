// Pure feedback validation and sanitization for Mitra workspace replies (#478, ADR 0089).
// Persistence lives in feedbackStore.ts so pure logic tests run without a database.

import { z } from 'zod';
import { untrusted } from '@/lib/ai/untrusted';
import { FEEDBACK_RATINGS, FEEDBACK_TAGS, type FeedbackRating, type FeedbackTag, type MessageFeedback } from './types';

export const MAX_FEEDBACK_NOTE_CHARS = 240;
export const MAX_FEEDBACK_TAGS = 4;

export const feedbackInputSchema = z.object({
  messageId: z.string().trim().min(1).max(120),
  rating: z.enum(FEEDBACK_RATINGS),
  tags: z.array(z.enum(FEEDBACK_TAGS)).max(MAX_FEEDBACK_TAGS).optional().default([]),
  note: z.string().trim().max(MAX_FEEDBACK_NOTE_CHARS * 2).optional(),
});

export interface ValidatedFeedbackInput {
  readonly messageId: string;
  readonly rating: FeedbackRating;
  readonly tags: readonly FeedbackTag[];
  readonly note: string | null;
}

export type ParseFeedbackResult =
  | { readonly ok: true; readonly data: ValidatedFeedbackInput }
  | { readonly ok: false; readonly error: string };

export interface FeedbackStore {
  readonly upsert: (userId: string, conversationId: string, input: ValidatedFeedbackInput) => Promise<MessageFeedback>;
  readonly upsertIfMissing?: (userId: string, conversationId: string, input: ValidatedFeedbackInput) => Promise<boolean>;
  readonly listByConversation: (userId: string, conversationId: string) => Promise<MessageFeedback[]>;
  readonly deleteByConversation: (userId: string, conversationId: string) => Promise<number>;
}

/** Parses and sanitizes feedback payloads without mutating inputs. */
export function parseFeedbackInput(raw: unknown): ParseFeedbackResult {
  const parsed = feedbackInputSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: 'Invalid feedback payload.' };
  }
  const uniqueTags = [...new Set(parsed.data.tags)].slice(0, MAX_FEEDBACK_TAGS);
  const rawNote = parsed.data.note?.trim() ?? '';
  const note = rawNote ? untrusted(rawNote, MAX_FEEDBACK_NOTE_CHARS) : null;
  return {
    ok: true,
    data: {
      messageId: parsed.data.messageId,
      rating: parsed.data.rating,
      tags: uniqueTags,
      note: note && note.length > 0 ? note : null,
    },
  };
}
