import { describe, expect, it } from 'vitest';
import { completionHeadline, completionMessage, completionRecap, tickerStrip } from './completion';

const queued = { holdings: 13, analystsQueued: 13, hasAiKey: true };

describe('completionMessage', () => {
  it('says analysts start on the next run, not that they are live', () => {
    expect(completionMessage(queued, 'hosted')).toBe('13 analysts will start building dossiers on the next scheduled run.');
    expect(completionMessage({ ...queued, analystsQueued: 1 }, 'hosted')).toMatch(/^1 analyst will/);
  });
  it('explains why none are queued', () => {
    const noKey = completionMessage({ holdings: 3, analystsQueued: 0, hasAiKey: false }, 'hosted');
    expect(noKey).toMatch(/holdings you add are not watched/);
    expect(noKey).toMatch(/no working AI key/);
    expect(noKey).toMatch(/price alerts, the screener and stock pages/);
    expect(noKey).toMatch(/in Settings/);
    expect(completionMessage({ holdings: 3, analystsQueued: 0, hasAiKey: true }, 'hosted')).toMatch(/switched off/);
    expect(completionMessage({ holdings: 0, analystsQueued: 0, hasAiKey: false }, 'hosted')).toMatch(/Add holdings/);
  });
  it('claims nothing about the key when the lookup failed', () => {
    const unknown = { holdings: 3, analystsQueued: 0, hasAiKey: null };
    expect(completionMessage(unknown, 'hosted')).toBe('Your holdings are saved.');
    expect(completionHeadline(unknown)).toBe('Your holdings are saved');
    const [, analysts, ai] = completionRecap(unknown, null, null, 'hosted');
    expect(`${analysts.value} ${analysts.lines.join(' ')} ${ai.value} ${ai.lines.join(' ')}`).not.toMatch(/No |Not watch|switched off|Automatic analysts off/);
  });
  it('does not call a saved key working when the server says none does', () => {
    const [, , ai] = completionRecap({ holdings: 2, analystsQueued: 0, hasAiKey: false }, null, 'gemini', 'hosted');
    expect(ai.value).toBe('No working key');
  });
});

describe('completionHeadline', () => {
  it('depends on whether there are holdings', () => {
    expect(completionHeadline(queued)).toBe('Your desk is ready');
    expect(completionHeadline({ holdings: 3, analystsQueued: 0, hasAiKey: false })).toBe('Your holdings are saved');
    expect(completionHeadline({ holdings: 0, analystsQueued: 0, hasAiKey: false })).toBe('Your setup is saved');
  });
});

describe('completionRecap', () => {
  it('shows the real numbers of the chosen profile, queued analysts and the saved provider', () => {
    const [risk, analysts, ai] = completionRecap(queued, 'balanced', 'gemini', 'hosted');
    expect(risk.value).toBe('Balanced growth');
    expect(risk.lines).toEqual(['10% trailing stop', '20% drawdown alert', '15% single-stock limit']);
    expect(analysts.value).toBe('13 analysts queued');
    expect(analysts.lines.join(' ')).toContain('08:30 IST when something material is logged');
    expect(ai.value).toBe('Google Gemini · key saved');
    expect(ai.lines).not.toContain('Unlimited');
  });
  it('is honest when nothing was set up', () => {
    const [risk, analysts, ai] = completionRecap({ holdings: 0, analystsQueued: 0, hasAiKey: false }, null, null, 'hosted');
    expect(risk.value).toBe('Not chosen');
    expect(analysts.value).toBe('No holdings yet');
    expect(ai.value).toBe('No key yet');
  });
  it('says analysts are not watching when there is no key', () => {
    const [, analysts] = completionRecap({ holdings: 2, analystsQueued: 0, hasAiKey: false }, 'balanced', null, 'hosted');
    expect(analysts.value).toBe('New holdings not watched');
  });
  it('does not claim there is no key when a self-hosted server provides one', () => {
    const [, , ai] = completionRecap(queued, 'balanced', null, 'hosted');
    expect(ai.value).toBe('Server key');
  });
  it('does not promise a morning brief when no analysts are queued', () => {
    const [, analysts] = completionRecap({ holdings: 2, analystsQueued: 0, hasAiKey: false }, 'balanced', null, 'hosted');
    expect(analysts.lines.join(' ')).not.toMatch(/08:30/);
  });
});

describe('tickerStrip', () => {
  it('shows five and counts the rest', () => {
    expect(tickerStrip(['A', 'B', 'C', 'D', 'E', 'F', 'G'])).toEqual({ shown: ['A', 'B', 'C', 'D', 'E'], more: 2 });
    expect(tickerStrip(['A'])).toEqual({ shown: ['A'], more: 0 });
  });
});

describe('price alerts without a key (#1046)', () => {
  const noKey = { holdings: 3, analystsQueued: 0, hasAiKey: false };
  const said = (alerts: 'hosted' | 'while-running' | 'off') =>
    `${completionMessage(noKey, alerts)} ${completionRecap(noKey, null, null, alerts)[2].lines.join(' ')}`;

  it('says a self-host checks them while the app is running', () => {
    expect(completionMessage(noKey, 'while-running')).toMatch(/checked while the app is running/);
    expect(completionRecap(noKey, null, null, 'while-running')[2].lines.join(' ')).toMatch(/alerts.*while the app is running/);
  });
  it('does not claim them when the schedule is off', () => {
    expect(said('off')).not.toMatch(/alert/);
  });
});
