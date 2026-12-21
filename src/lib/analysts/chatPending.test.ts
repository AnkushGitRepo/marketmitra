import { describe, expect, it } from 'vitest';
import { lastUserText, showPendingReply } from './chatPending';

describe('showPendingReply', () => {
  it('shows from the moment a message is sent until the reply has a part', () => {
    expect(showPendingReply('submitted', 'user')).toBe(true);
    // The model can stream for a while before the first part exists, and the request may already be "streaming".
    expect(showPendingReply('streaming', 'user')).toBe(true);
  });
  it('hides once the assistant reply exists, because that row carries the orb itself', () => {
    expect(showPendingReply('streaming', 'assistant')).toBe(false);
    expect(showPendingReply('submitted', 'assistant')).toBe(false);
  });
  it('hides when nothing is in flight or the request failed', () => {
    expect(showPendingReply('ready', 'user')).toBe(false);
    expect(showPendingReply('error', 'user')).toBe(false);
    expect(showPendingReply('ready', undefined)).toBe(false);
  });
});

describe('lastUserText', () => {
  it('joins the text parts of the newest user message only', () => {
    const msgs = [
      { role: 'user', parts: [{ type: 'text', text: 'old' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'reply' }] },
      { role: 'user', parts: [{ type: 'text', text: 'see https://x.test/a' }, { type: 'file' }, { type: 'text', text: 'and this' }] },
    ];
    expect(lastUserText(msgs)).toBe('see https://x.test/a\nand this');
    expect(lastUserText([])).toBe('');
  });
});
