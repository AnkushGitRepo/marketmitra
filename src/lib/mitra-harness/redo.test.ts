import { describe, expect, it } from 'vitest';
import {
  REDO_TEMPERATURE,
  buildRedoPromptContext,
  buildSessionDislikeHint,
  formatRedoReflectionSummary,
} from './redo';

describe('buildRedoPromptContext', () => {
  it('instructs Mitra not to repeat the rejected reply and fences prior text as untrusted', () => {
    const out = buildRedoPromptContext({
      previousReplyText: 'TCS looks strong overall.\n\n<follow_ups>\nCheck P/E?\nCheck peers?\n</follow_ups>',
      previousToolNames: ['get_quote'],
    });
    expect(out).toContain('REDO INSTRUCTION');
    expect(out).toContain('Do NOT repeat');
    expect(out).toContain('Tools used in the rejected attempt: get_quote.');
    expect(out).toContain('TCS looks strong overall.');
    expect(out).not.toContain('<follow_ups>');
    expect(out).toContain('<rejected_reply>');
    expect(REDO_TEMPERATURE).toBeGreaterThan(0.4);
  });

  it('works cleanly when the previous reply had no text', () => {
    const out = buildRedoPromptContext({ previousReplyText: '   ' });
    expect(out).toContain('REDO INSTRUCTION');
    expect(out).not.toContain('Rejected previous reply');
  });
});

describe('buildSessionDislikeHint', () => {
  it('returns empty string when count is zero and a crisp hint when positive', () => {
    expect(buildSessionDislikeHint(0)).toBe('');
    expect(buildSessionDislikeHint(1)).toContain('an earlier reply');
    expect(buildSessionDislikeHint(3)).toContain('3 earlier replies');
  });
});

describe('formatRedoReflectionSummary', () => {
  it('summarizes prior tools, verification issues, and a bounded excerpt', () => {
    const summary = formatRedoReflectionSummary({
      previousReplyText: 'Here is a very long generic overview of HDFC Bank without live numbers.',
      toolCalls: [{ name: 'get_quote', count: 1, failed: 0 }],
      verificationIssues: ['Missing disclaimer'],
    });
    expect(summary).toContain('User clicked Redo');
    expect(summary).toContain('get_quote(1/0err)');
    expect(summary).toContain('Missing disclaimer');
    expect(summary).toContain('HDFC Bank');
  });
});
