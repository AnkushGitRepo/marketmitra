import { describe, expect, it } from 'vitest';
import { asksAboutUnnamedHolding, mustAskWhichHolding } from './mustAsk';

describe('asksAboutUnnamedHolding', () => {
  it.each([
    'Should I add to my position?',
    'should i sell my stock',
    'Is it time to book profit on my holding?',
    'Should I average down on my position now?',
    'Do I exit my investment?',
  ])('matches %s', (text) => expect(asksAboutUnnamedHolding(text)).toBe(true));

  it.each([
    'Should I add to my position in TCS?',
    'Should I sell my TCS holding?',
    'Should I sell my position on Infosys?',
    'How are my holdings doing?',
    'Should I buy TCS?',
    'What is a position size?',
  ])('leaves %s to the model', (text) => expect(asksAboutUnnamedHolding(text)).toBe(false));
});

describe('mustAskWhichHolding', () => {
  const base = { text: 'Should I add to my position?', userTurns: 1, holdings: 3 };

  it('asks on a first turn with several holdings', () => expect(mustAskWhichHolding(base)).toBe(true));

  it('does not ask when earlier turns or a single holding answer it', () => {
    expect(mustAskWhichHolding({ ...base, userTurns: 2 })).toBe(false);
    expect(mustAskWhichHolding({ ...base, holdings: 1 })).toBe(false);
  });
});
