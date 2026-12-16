import { describe, expect, it } from 'vitest';
import { selectPlaybooks } from './select';
import type { PlaybookContext } from './types';

const baseCtx = (over: Partial<PlaybookContext> = {}): PlaybookContext => ({
  surface: 'workspace',
  userText: 'What is TCS P/E right now?',
  recentUserText: 'What is TCS P/E right now?',
  hasAttachments: false,
  hasNotes: false,
  canSearchWeb: false,
  platformAccess: false,
  canShowCards: false,
  memoryOn: true,
  canWriteMemory: true,
  advisorToolsOnly: false,
  ...over,
});

describe('selectPlaybooks', () => {
  it('omits screener and attachment playbooks on a simple quote question', () => {
    const res = selectPlaybooks(baseCtx());
    expect(res.matchedIds).toEqual(['memory@1.0.0']);
  });

  it('routes screener and holdings playbooks when matching intents appear', () => {
    const res = selectPlaybooks(
      baseCtx({
        userText: 'Find low-debt IT stocks with ROE > 15 and check my portfolio allocation',
        hasNotes: true,
        canSearchWeb: true,
        platformAccess: true,
        platformCatalogText: 'GET /api/holdings — List holdings',
      })
    );
    expect(res.matchedIds).toContain('screener@1.0.0');
    expect(res.matchedIds).toContain('notes@1.0.0');
    expect(res.matchedIds).toContain('holdings_execution@1.0.0');
    expect(res.matchedIds).toContain('platform_api@1.0.0');
    expect(res.matchedIds).toContain('web_research@1.0.0');
    expect(res.matchedIds).toContain('memory@1.0.0');
  });

  it('disables discovery, notes, web, and memory playbooks in advisorToolsOnly mode', () => {
    const res = selectPlaybooks(
      baseCtx({
        userText: 'Find cheap stocks after crash',
        hasNotes: true,
        canSearchWeb: true,
        hasAttachments: true,
        advisorToolsOnly: true,
      })
    );
    expect(res.matchedIds).toEqual(['attachments@1.0.0']);
  });
});
