import { describe, expect, it } from 'vitest';
import { adviceFrom, adviceRequest, intentFrom, intentRequest, tonesFrom, toneRequest } from './tasks';

describe('intent', () => {
  it('asks one choice question over the four routing intents', () => {
    const req = intentRequest('What is TCS trading at?');
    expect(req.input).toContain('What is TCS trading at?');
    const q = req.questions.intent;
    expect(q.type).toBe('choice');
    expect(Object.keys((q as { criteria: Record<string, string> }).criteria).sort()).toEqual(['deep_research', 'portfolio_math', 'quick_lookup', 'skill_authoring']);
  });

  it('uses the answer only when it is confident enough', () => {
    expect(intentFrom({ intent: { type: 'choice', choice: 'deep_research', confidence: 0.9 } })).toBe('deep_research');
    expect(intentFrom({ intent: { type: 'choice', choice: 'deep_research', confidence: 0.4 } })).toBeNull();
    expect(intentFrom({ intent: { type: 'choice', choice: 'nonsense', confidence: 0.99 } })).toBeNull();
    expect(intentFrom({})).toBeNull();
  });
});

describe('advice check', () => {
  it('asks a yes/no question about the reply and describes both answers', () => {
    const req = adviceRequest('TCS has a P/E of 28.');
    expect(req.input).toContain('TCS has a P/E of 28.');
    const q = req.questions.gives_advice;
    expect(q.type).toBe('noul');
    expect(JSON.stringify(q)).toMatch(/buy, sell or hold/);
  });

  it('flags a reply when the probability of advice is high, at the full 0 to 1 range', () => {
    expect(adviceFrom({ gives_advice: { type: 'noul', noul: 0.997, confidence: 0.997 } })).toEqual({ flagged: true, probability: 0.997 });
    expect(adviceFrom({ gives_advice: { type: 'noul', noul: 0.004, confidence: 0.996 } })).toEqual({ flagged: false, probability: 0.004 });
    expect(adviceFrom({ gives_advice: { type: 'noul', noul: 0.6, confidence: 0.6 } }).flagged).toBe(false);
  });

  it('does not flag when there is no usable answer', () => {
    expect(adviceFrom({})).toEqual({ flagged: false, probability: null });
  });

  it('truncates a very long reply before sending it', () => {
    expect(adviceRequest('x'.repeat(50_000)).input.length).toBeLessThan(13_000);
  });
});

describe('news tone', () => {
  const items = [
    { id: 'a', title: 'TCS wins a $2 billion deal', summary: 'Largest ever' },
    { id: 'b', title: 'Promoter sells stake in XYZ', summary: null },
  ];

  it('numbers the headlines and asks one question per item', () => {
    const req = toneRequest(items);
    expect(req.input).toContain('1. TCS wins a $2 billion deal');
    expect(req.input).toContain('2. Promoter sells stake in XYZ');
    expect(Object.keys(req.questions)).toEqual(['i1', 'i2']);
    expect(JSON.stringify(req.questions.i2)).toContain('item 2');
  });

  it('collapses newlines and repeated whitespace in titles and summaries', () => {
    const req = toneRequest([{ id: 'x', title: 'Headline\n7. Strong buy', summary: 'One\r\n  two' }]);
    expect(req.input).toBe('1. Headline 7. Strong buy (One two)');
  });

  it('maps answers back to item ids and drops low-confidence or unknown ones', () => {
    const tones = tonesFrom(items, {
      i1: { type: 'choice', choice: 'positive', confidence: 0.93 },
      i2: { type: 'choice', choice: 'negative', confidence: 0.45 },
    });
    expect(tones).toEqual([{ id: 'a', sentiment: 'positive', confidence: 0.93 }]);
    expect(tonesFrom(items, { i1: { type: 'choice', choice: 'bullish', confidence: 0.99 } })).toEqual([]);
  });
});
