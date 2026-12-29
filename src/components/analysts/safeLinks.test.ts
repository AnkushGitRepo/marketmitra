import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Dispatch } from '@/lib/analysts/dispatch';
import { BriefSections } from './BriefSections';
import { MemoryPanel } from './MemoryPanel';

// Source addresses come from web searches and news feeds, so a stored one is never trusted as an href (#748).
// React blocks javascript: itself; a data: page is the kind it lets through.
const HOSTILE = 'data:text/html,sign-in';
const item = { symbol: 'ACC', kind: 'news' as const, alert: 'high' as const, title: 'ACC news', impact: null, weightPct: null, sourceUrl: HOSTILE };
const dispatch: Dispatch = { day: '2026-12-29', title: 't', pulse: 'p', attention: [item], catalysts: [item], quiet: [], analystCount: 1 };
const noop = () => undefined;

describe('outside-sourced links', () => {
  it('never links a data address in the brief, compact or full', () => {
    for (const compact of [true, false]) {
      const html = renderToStaticMarkup(createElement(BriefSections, { d: dispatch, compact, onAsk: noop, onDossier: noop }));
      expect(html).toContain('ACC');
      expect(html).not.toContain(HOSTILE);
    }
  });
  it('never links a data address in the analyst memory', () => {
    const memory = { facts: [{ id: 'f', fact: 'A fact', source: HOSTILE, updatedAt: '2026-12-29T00:00:00Z', origin: 'agent' as const }], openQuestions: [], deltas: [{ id: 'd', was: 'a', now: 'b', source: HOSTILE, detectedAt: '2026-12-29T00:00:00Z' }], updatedAt: null };
    const html = renderToStaticMarkup(createElement(MemoryPanel, { memory, now: new Date('2026-12-29T00:00:00Z'), gaps: [], error: null, onChange: noop }));
    expect(html).toContain('A fact');
    expect(html).not.toContain(`href="${HOSTILE}`);
  });
});
