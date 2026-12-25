import { describe, expect, it } from 'vitest';
import { chatStartError, draftAfterSend, pendingAfterSend } from './composerSend';

describe('draftAfterSend', () => {
  it('clears the box when nothing changed while the message was going out', () => {
    expect(draftAfterSend('Is TCS cheap?', 'Is TCS cheap?')).toBe('');
  });
  it('keeps only what was typed after the send started', () => {
    expect(draftAfterSend('first second', 'first')).toBe('second');
  });
  it('keeps a draft that was rewritten in the meantime', () => {
    expect(draftAfterSend('something else', 'first')).toBe('something else');
  });
});

describe('pendingAfterSend', () => {
  it('drops only the attachments that were sent', () => {
    const pending = [{ key: 'a' }, { key: 'b' }];
    expect(pendingAfterSend(pending, ['a'])).toEqual([{ key: 'b' }]);
    expect(pending).toHaveLength(2);
  });
});

describe('chatStartError', () => {
  it('says the message was not sent, with the reason', () => {
    expect(chatStartError(new Error('Conversation limit reached. Delete some old chats first.'))).toBe(
      'Your message was not sent. Conversation limit reached. Delete some old chats first.'
    );
  });
  it('has a plain fallback for a non-error', () => {
    expect(chatStartError(null)).toBe('Your message was not sent. Please try again.');
  });
});
