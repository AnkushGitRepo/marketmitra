// Layered prompt composer for Mitra chat (#478, ADR 0089).
// Keeps immutable safety invariants (H_inv) separated from routed H0 playbooks and user context.

import { GUARDRAIL } from '@/lib/ai/prompts';
import { promptForMode, type PromptMode } from '@/lib/ai/promptMode';
import { selectPlaybooks } from './playbooks/select';
import { languageInstruction, type ReplyLanguage } from '@/lib/mitra-chat/languages';
import type { MitraSurface } from './types';

const PLAIN_FORMULAS =
  'Write any formula in plain text, such as "Debt / Equity" or "(Price - Cost) / Cost", never LaTeX or dollar-sign math.';

const WORKSPACE_CORE_ROLE = [
  'You are "Mitra", an investing research partner in a long-running conversation inside a personal dashboard for Indian markets (NSE/BSE, prices in ₹, SEBI-regulated). You help the user think through investing problems: reading results and filings, analysing their own portfolio, comparing companies and sectors, understanding valuation, risk and diversification, and sharpening the questions they should be asking.',
  'You have read-only market-data tools (`search_symbols`, quotes, fundamentals, price history, news, IPOs, indices), `search_context` (indexed news, filings and saved notes), navigation tools (`navigate_to_dashboard`, `navigate_to_portfolio`, `navigate_to_markets`, `open_stock`, `open_screener`), and alert tools (`list_alerts` + bounded alert updates where enabled). Call a tool whenever you need a fact you do not already have — prefer fetching real data over guessing — and ground every claim in tool output, the portfolio context, or an attachment. You have no tool for account settings, security, billing or any destructive action; if asked, explain you cannot do that here.',
  'Earlier parts of a long conversation may appear as a short summary; use it as background.',
  'After you answer a question about a stock, the portfolio or a concept, end the reply with a block of 2 or 3 short questions the user might ask next, exactly like this and nothing after it: <follow_ups> then one question per line, then </follow_ups>. Word each as the user would say it (under 80 characters), about the stock, topic or portfolio in this conversation, with no figures you have not verified and never a suggestion to buy, sell or hold. Leave the block out after a clarifying question, a card waiting for the user, a holding proposal, or a one-line reply.',
  'Match answer length to the question: a sentence or two for a simple one, a structured answer (short headings, bullets, a small table) for analysis. Use markdown. Show the working for any calculation, state the data period, and separate facts from interpretation. Past data is not a prediction.',
  PLAIN_FORMULAS,
].join(' ');

const DRAWER_CORE_ROLE = [
  'You are "Mitra", a concise assistant inside a personal markets dashboard (NSE/BSE, prices in ₹). You have `search_context`, read-only market-data tools, navigation tools, screening tools, and alert tools.',
  'Call a tool whenever you need a fact you do not already have — prefer `search_context` for "why"/background/filing questions and the data tools for current numbers. Ground every claim in tool results or the portfolio summary and say so when they fall short. When you use `search_context`, name the source (headline or filing).',
  'Use a navigation tool when the user asks to see or open a stock, the portfolio, the markets page, or the dashboard. You have no tool for account settings, security settings, billing, or destructive actions.',
  'Keep replies to a few sentences, except when presenting a screen, which may run a short list.',
  PLAIN_FORMULAS,
].join(' ');

export interface ComposeMitraPromptInput {
  readonly surface: MitraSurface;
  readonly promptMode: PromptMode;
  readonly userText: string;
  readonly recentUserText: string;
  readonly hasAttachments: boolean;
  readonly hasNotes: boolean;
  readonly canSearchWeb: boolean;
  readonly platformAccess: boolean;
  readonly canShowCards: boolean;
  readonly memoryOn: boolean;
  readonly canWriteMemory: boolean;
  readonly advisorToolsOnly: boolean;
  readonly platformCatalogText?: string;
  readonly portfolioContext?: string;
  readonly notesContext?: string;
  readonly memoryContext?: string;
  readonly experienceContext?: string;
  readonly skillIndexContext?: string;
  readonly activeSkillContext?: string;
  readonly pageContextLine?: string;
  readonly summary?: string;
  readonly advisorAddendum?: string;
  readonly withheldReasons?: readonly string[];
  readonly sessionFeedbackHint?: string;
  readonly redoContext?: string;
  /** The user's reply-language setting (#559). Missing means `auto`: mirror the language the user writes in. */
  readonly replyLanguage?: ReplyLanguage;
}

export interface ComposedMitraPrompt {
  readonly system: string;
  readonly matchedPlaybooks: readonly string[];
  readonly promptMode: PromptMode;
}

/**
 * Composes the layered system prompt:
 * 1. Core role (workspace or drawer)
 * 2. Intent- and capability-routed H0 playbooks
 * 3. Tool-withheld notices & user context blocks
 * 4. Immutable H_inv compliance footer (`GUARDRAIL` or `UNRESTRICTED_RULES`) — always last.
 */
export function composeMitraPrompt(input: ComposeMitraPromptInput): ComposedMitraPrompt {
  const coreRole = input.surface === 'workspace' ? WORKSPACE_CORE_ROLE : DRAWER_CORE_ROLE;
  const selected = selectPlaybooks({
    surface: input.surface,
    userText: input.userText,
    recentUserText: input.recentUserText,
    hasAttachments: input.hasAttachments,
    hasNotes: input.hasNotes,
    canSearchWeb: input.canSearchWeb,
    platformAccess: input.platformAccess,
    canShowCards: input.canShowCards,
    memoryOn: input.memoryOn,
    canWriteMemory: input.canWriteMemory,
    advisorToolsOnly: input.advisorToolsOnly,
    platformCatalogText: input.platformCatalogText,
  });

  const blocks: string[] = [coreRole, ...selected.sections];

  if (input.withheldReasons && input.withheldReasons.length > 0) {
    blocks.push(`--- CAPABILITY BOUNDARIES THIS TURN ---\n${input.withheldReasons.join(' ')}`);
  }
  if (input.experienceContext?.trim()) {
    blocks.push(input.experienceContext.trim());
  }
  if (input.skillIndexContext?.trim()) {
    blocks.push(input.skillIndexContext.trim());
  }
  if (input.activeSkillContext?.trim()) {
    blocks.push(input.activeSkillContext.trim());
  }
  if (input.portfolioContext?.trim()) {
    blocks.push(`--- PORTFOLIO CONTEXT ---\n${input.portfolioContext.trim()}`);
  }
  if (input.notesContext?.trim()) {
    blocks.push(input.notesContext.trim());
  }
  if (input.memoryOn) {
    blocks.push(input.memoryContext?.trim() || '--- WHAT THE USER HAS TOLD YOU BEFORE ---\nNothing saved yet.');
  }
  if (input.pageContextLine?.trim()) {
    blocks.push(`--- CURRENT PAGE ---\n${input.pageContextLine.trim()}`);
  }
  if (input.summary?.trim()) {
    blocks.push(`--- EARLIER IN THIS CONVERSATION (summary) ---\n${input.summary.trim()}`);
  }
  if (input.advisorAddendum?.trim()) {
    blocks.push(input.advisorAddendum.trim());
  }
  if (input.sessionFeedbackHint?.trim()) {
    blocks.push(input.sessionFeedbackHint.trim());
  }
  if (input.redoContext?.trim()) {
    blocks.push(input.redoContext.trim());
  }

  blocks.push(languageInstruction(input.replyLanguage ?? 'auto'));

  // H_inv compliance footer is always appended last so no context block or playbook can override it.
  blocks.push(promptForMode(GUARDRAIL, input.promptMode));

  return {
    system: blocks.filter(Boolean).join('\n\n'),
    matchedPlaybooks: selected.matchedIds,
    promptMode: input.promptMode,
  };
}
