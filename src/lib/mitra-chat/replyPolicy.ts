import { hasReplyContent } from './askUser';

interface ReplyOutcome {
  readonly isAborted: boolean;
  /** The reader went away (Stop, a closed tab). The AI SDK reports it separately from an abort chunk. */
  readonly isCancelled: boolean;
  readonly finishReason: string | undefined;
  readonly parts: Parameters<typeof hasReplyContent>[0];
}

/**
 * Whether a finished stream's reply is stored. Only a completed reply is: a cut-off one would make the client's retry look
 * like a new turn, and a half-streamed tool call left in history can make the next provider request invalid (#752).
 */
export function shouldSaveReply(outcome: ReplyOutcome): boolean {
  if (outcome.isAborted || outcome.isCancelled || outcome.finishReason === 'error') return false;
  return hasReplyContent(outcome.parts);
}
