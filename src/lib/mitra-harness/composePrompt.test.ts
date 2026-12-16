import { describe, expect, it } from 'vitest';
import { GUARDRAIL } from '@/lib/ai/prompts';
import { UNRESTRICTED_DISCLAIMER, UNRESTRICTED_RULES } from '@/lib/ai/promptMode';
import { composeMitraPrompt } from './composePrompt';

describe('composeMitraPrompt', () => {
  it('places GUARDRAIL as the final H_inv block in guarded mode', () => {
    const out = composeMitraPrompt({
      surface: 'workspace',
      promptMode: 'guarded',
      userText: 'Explain my portfolio cash balance',
      recentUserText: 'Explain my portfolio cash balance',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: false,
      platformAccess: false,
      canShowCards: false,
      memoryOn: true,
      canWriteMemory: true,
      advisorToolsOnly: false,
      portfolioContext: 'Holdings: TCS',
    });

    expect(out.system.endsWith(GUARDRAIL)).toBe(true);
    expect(out.system).not.toContain(UNRESTRICTED_DISCLAIMER);
    expect(out.matchedPlaybooks).toContain('holdings_execution@1.0.0');
    expect(out.matchedPlaybooks).not.toContain('screener@1.0.0');
  });

  it('swaps trailing GUARDRAIL for UNRESTRICTED_RULES when promptMode is unrestricted', () => {
    const out = composeMitraPrompt({
      surface: 'drawer',
      promptMode: 'unrestricted',
      userText: 'Find high ROE IT stocks',
      recentUserText: 'Find high ROE IT stocks',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: false,
      platformAccess: false,
      canShowCards: false,
      memoryOn: false,
      canWriteMemory: false,
      advisorToolsOnly: false,
    });

    expect(out.system.endsWith(UNRESTRICTED_RULES)).toBe(true);
    expect(out.system).not.toContain(GUARDRAIL);
    expect(out.matchedPlaybooks).toContain('screener@1.0.0');
  });

  it('places experienceContext before trailing H_inv GUARDRAIL so learned rules cannot override compliance', () => {
    const out = composeMitraPrompt({
      surface: 'workspace',
      promptMode: 'guarded',
      userText: 'Check my portfolio',
      recentUserText: 'Check my portfolio',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: false,
      platformAccess: false,
      canShowCards: false,
      memoryOn: true,
      canWriteMemory: true,
      advisorToolsOnly: false,
      experienceContext: '--- LEARNED WORKFLOW HABITS FOR THIS USER ---\n- [format] Prefer concise bullets.',
    });
    expect(out.system).toContain('Prefer concise bullets.');
    expect(out.system.endsWith(GUARDRAIL)).toBe(true);
    expect(out.system.indexOf('Prefer concise bullets.')).toBeLessThan(out.system.lastIndexOf(GUARDRAIL));
  });

  it('places skillIndexContext and activeSkillContext before trailing H_inv GUARDRAIL', () => {
    const out = composeMitraPrompt({
      surface: 'workspace',
      promptMode: 'guarded',
      userText: '/ipo Tata Capital',
      recentUserText: '/ipo Tata Capital',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: true,
      platformAccess: true,
      canShowCards: false,
      memoryOn: true,
      canWriteMemory: true,
      advisorToolsOnly: false,
      skillIndexContext: 'AVAILABLE SKILLS:\n- ipo-rhp-analyzer (/ipo): Evaluates IPOs.',
      activeSkillContext: '--- ACTIVATED SKILL: ipo-rhp-analyzer (/ipo) ---\nCheck Fresh vs OFS.',
    });
    expect(out.system).toContain('ipo-rhp-analyzer (/ipo)');
    expect(out.system).toContain('Check Fresh vs OFS.');
    expect(out.system.endsWith(GUARDRAIL)).toBe(true);
    expect(out.system.indexOf('Check Fresh vs OFS.')).toBeLessThan(out.system.lastIndexOf(GUARDRAIL));
  });

  it('places redoContext and sessionFeedbackHint before trailing H_inv GUARDRAIL', () => {
    const out = composeMitraPrompt({
      surface: 'workspace',
      promptMode: 'guarded',
      userText: 'Explain TCS valuation',
      recentUserText: 'Explain TCS valuation',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: true,
      platformAccess: true,
      canShowCards: false,
      memoryOn: true,
      canWriteMemory: true,
      advisorToolsOnly: false,
      sessionFeedbackHint: '--- SESSION FEEDBACK SIGNAL ---\nPrefer crisp tool-verified facts.',
      redoContext: '--- REDO INSTRUCTION ---\nDo not repeat the rejected answer.',
    });
    expect(out.system).toContain('SESSION FEEDBACK SIGNAL');
    expect(out.system).toContain('REDO INSTRUCTION');
    expect(out.system.endsWith(GUARDRAIL)).toBe(true);
    expect(out.system.indexOf('REDO INSTRUCTION')).toBeLessThan(out.system.lastIndexOf(GUARDRAIL));
  });

  it('adds the reply-language block before the guardrail, mirroring the user by default (#559)', () => {
    const base = {
      surface: 'workspace' as const,
      promptMode: 'guarded' as const,
      userText: 'hi',
      recentUserText: 'hi',
      hasAttachments: false,
      hasNotes: false,
      canSearchWeb: false,
      platformAccess: false,
      canShowCards: false,
      memoryOn: false,
      canWriteMemory: false,
      advisorToolsOnly: false,
    };
    const auto = composeMitraPrompt(base).system;
    expect(auto).toContain('--- REPLY LANGUAGE ---');
    expect(auto).toMatch(/Mirror the language/);
    expect(auto.endsWith(GUARDRAIL)).toBe(true);

    const tamil = composeMitraPrompt({ ...base, replyLanguage: 'ta' }).system;
    expect(tamil).toContain('Reply in Tamil');
    expect(tamil.indexOf('--- REPLY LANGUAGE ---')).toBeLessThan(tamil.lastIndexOf(GUARDRAIL));
    expect(tamil.endsWith(GUARDRAIL)).toBe(true);
  });
});
