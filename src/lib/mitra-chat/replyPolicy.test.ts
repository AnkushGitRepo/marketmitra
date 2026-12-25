import { describe, expect, it } from 'vitest';
import { shouldSaveReply } from './replyPolicy';

const text = [{ type: 'text', text: 'A reply' }];

describe('shouldSaveReply (#752)', () => {
  it('saves a finished reply', () => {
    expect(shouldSaveReply({ isAborted: false, isCancelled: false, finishReason: 'stop', parts: text })).toBe(true);
  });
  it('does not save a reply the reader walked away from (Stop or a closed tab)', () => {
    expect(shouldSaveReply({ isAborted: false, isCancelled: true, finishReason: undefined, parts: text })).toBe(false);
  });
  it('does not save an aborted or failed reply, or an empty one', () => {
    expect(shouldSaveReply({ isAborted: true, isCancelled: false, finishReason: 'stop', parts: text })).toBe(false);
    expect(shouldSaveReply({ isAborted: false, isCancelled: false, finishReason: 'error', parts: text })).toBe(false);
    expect(shouldSaveReply({ isAborted: false, isCancelled: false, finishReason: 'stop', parts: [] })).toBe(false);
  });
});
