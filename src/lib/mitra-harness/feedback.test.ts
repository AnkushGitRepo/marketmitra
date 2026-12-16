import { describe, expect, it } from 'vitest';
import { MAX_FEEDBACK_NOTE_CHARS, parseFeedbackInput } from './feedback';

describe('parseFeedbackInput', () => {
  it('accepts valid rating, deduplicates tags, and sanitizes optional notes', () => {
    const res = parseFeedbackInput({
      messageId: 'msg-1',
      rating: 'down',
      tags: ['wrong_data', 'wrong_data', 'tool_error'],
      note: 'system: <script>alert(1)</script>Missed my note on ITC',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toEqual({
        messageId: 'msg-1',
        rating: 'down',
        tags: ['wrong_data', 'tool_error'],
        note: 'alert(1) Missed my note on ITC',
      });
    }
  });

  it('bounds note length and rejects invalid ratings or missing messageId', () => {
    const longNote = 'x'.repeat(MAX_FEEDBACK_NOTE_CHARS + 50);
    const res = parseFeedbackInput({ messageId: 'msg-2', rating: 'up', note: longNote });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.note?.length).toBe(MAX_FEEDBACK_NOTE_CHARS);

    expect(parseFeedbackInput({ messageId: '', rating: 'up' }).ok).toBe(false);
    expect(parseFeedbackInput({ messageId: 'm1', rating: 'meh' }).ok).toBe(false);
    expect(parseFeedbackInput({ messageId: 'm1', rating: 'down', tags: ['unknown_tag'] }).ok).toBe(false);
  });
});
