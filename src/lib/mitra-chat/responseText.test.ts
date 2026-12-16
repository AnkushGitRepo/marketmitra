import { describe, expect, it } from 'vitest';
import type { UIMessage } from 'ai';
import { editableUserText, extractCopyableResponse, extractSpeakableResponse, markdownToSpeechText } from './responseText';

const msg = (role: UIMessage['role'], parts: UIMessage['parts']): UIMessage => ({
  id: 'm1',
  role,
  parts,
});

describe('extractCopyableResponse', () => {
  it('strips follow_ups blocks and joins text parts', () => {
    const m = msg('assistant', [
      { type: 'text', text: 'TCS trades at **28x** P/E.\n\n<follow_ups>\nCompare with Infosys?\nCheck margins?\n</follow_ups>' },
    ]);
    expect(extractCopyableResponse(m)).toBe('TCS trades at **28x** P/E.');
  });

  it('ignores non-text parts and empty blocks', () => {
    const m = msg('assistant', [
      { type: 'file', url: '/api/mitra/files/1', mediaType: 'image/png', filename: 'a.png' },
      { type: 'text', text: 'First paragraph.' },
      { type: 'text', text: '   ' },
      { type: 'text', text: 'Second paragraph.' },
    ]);
    expect(extractCopyableResponse(m)).toBe('First paragraph.\n\nSecond paragraph.');
  });
});

describe('markdownToSpeechText', () => {
  it('removes markdown formatting, links, URLs, tables, and follow_ups for clean TTS', () => {
    const raw = [
      '## Reliance Q2 Summary',
      '',
      '- **Revenue**: ₹2.3 lakh Cr ([BSE filing](https://bseindia.com/doc))',
      '- Check `ROCE` at https://example.com/long-url',
      '',
      '| Metric | Value |',
      '| --- | --- |',
      '| P/E | 25.4x |',
      '',
      '```json',
      '{"secret": 1}',
      '```',
      '',
      '<follow_ups>',
      'Show debt trend?',
      'Compare peers?',
      '</follow_ups>',
    ].join('\n');

    const spoken = markdownToSpeechText(raw);
    expect(spoken).not.toContain('##');
    expect(spoken).not.toContain('**');
    expect(spoken).not.toContain('https://');
    expect(spoken).not.toContain('|');
    expect(spoken).not.toContain('follow_ups');
    expect(spoken).not.toContain('Show debt trend?');
    expect(spoken).toContain('Reliance Q2 Summary');
    expect(spoken).toContain('Revenue: ₹2.3 lakh Cr (BSE filing)');
    expect(spoken).toContain('Code snippet omitted.');
    expect(spoken).toContain('P/E, 25.4x');
  });

  it('extractSpeakableResponse handles empty messages safely', () => {
    expect(extractSpeakableResponse(msg('assistant', []))).toBe('');
  });
});

describe('editableUserText', () => {
  it('joins user text parts and trims surrounding whitespace', () => {
    const m = msg('user', [
      { type: 'file', url: '/api/mitra/files/1', mediaType: 'application/pdf', filename: 'report.pdf' },
      { type: 'text', text: '  Summarise key risks  ' },
    ]);
    expect(editableUserText(m)).toBe('Summarise key risks');
  });
});
