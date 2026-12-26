import { describe, expect, it } from 'vitest';
import type { AvailableProviderGroup } from '@/lib/ai/modelRouterLogic';
import { chatStartError, draftAfterSend, isImeComposing, pendingAfterSend, resolveValidModelSelection } from './composerSend';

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

describe('isImeComposing', () => {
  it('detects standard isComposing and Safari keyCode 229', () => {
    expect(isImeComposing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(isImeComposing({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isImeComposing({ isComposing: false, keyCode: 13 })).toBe(false);
  });
});

describe('resolveValidModelSelection', () => {
  const groups: AvailableProviderGroup[] = [
    {
      provider: 'gemini',
      label: 'Google Gemini',
      activeKeyCount: 1,
      totalKeyCount: 1,
      models: [{ selectionId: 'gemini:gemini-2.5-pro', provider: 'gemini', model: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'reasoning', hint: 'Best reasoning' }],
    },
  ];

  it('keeps a valid stored model and resets stale ones to auto', () => {
    expect(resolveValidModelSelection('auto', groups)).toBe('auto');
    expect(resolveValidModelSelection('gemini:gemini-2.5-pro', groups)).toBe('gemini:gemini-2.5-pro');
    expect(resolveValidModelSelection('openai:gpt-5', groups)).toBe('auto');
    expect(resolveValidModelSelection('gemini:gemini-2.5-pro', [])).toBe('auto');
  });
});
