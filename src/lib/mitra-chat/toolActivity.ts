// What Mitra is doing right now, and a tidy summary of the tools it used (#338). Pure helpers over a message's parts, so they test
// without mocks. The question, card and holding-card tools are not "activity": they have their own UI.

import { ASK_USER_TOOL } from './askUser';
import { HOLDING_PROPOSAL_TOOL } from './holdingProposal';
import { FORGET_TOOL, REMEMBER_TOOL } from './memory/names';
import {
  LIST_SKILLS_TOOL,
  LOAD_SKILL_TOOL,
  SKILL_CREATE_TOOL,
  SKILL_UPDATE_TOOL,
} from '@/lib/mitra-skills/skillProposal';

export type ActivityStage = 'thinking' | 'researching' | 'tool' | 'writing';

export interface PartLike {
  readonly type: string;
  readonly text?: string;
  readonly state?: string;
}

export interface ToolCall {
  readonly name: string;
  readonly label: string;
  readonly running: boolean;
  readonly failed: boolean;
}

export interface ToolGroup {
  readonly name: string;
  readonly label: string;
  readonly count: number;
  readonly running: boolean;
  readonly failed: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  search_context: 'Searched your knowledge base',
  web_search: 'Searched the web',
  fetch_page: 'Read a web page',
  find_ipo_pages: 'Looked for IPO pages',
  list_notes: 'Listed your notes',
  get_note: 'Read one of your notes',
  search_symbols: 'Looked up the stock symbol',
  get_quote: 'Fetched the live quote',
  get_company_fundamentals: 'Fetched company fundamentals',
  get_price_history: 'Read the price history',
  get_news: 'Read the latest news',
  list_ipos: 'Checked IPO listings',
  get_ipo: 'Checked IPO details',
  get_indices: 'Checked market indices',
  run_screener: 'Ran the screener',
  get_screener_options: 'Checked screener options',
  validate_ipo_metrics: 'Checked the IPO maths',
  call_platform_api: 'Read your platform data',
  [LOAD_SKILL_TOOL]: 'Loaded workflow skill',
  [LIST_SKILLS_TOOL]: 'Listed saved skills',
};

/** Tools that read outside data, so the user sees "looking things up" rather than a generic "working". */
const RESEARCH_TOOLS: ReadonlySet<string> = new Set([
  'search_context',
  'list_notes',
  'get_note',
  'web_search',
  'fetch_page',
  'find_ipo_pages',
  'search_symbols',
  'get_quote',
  'get_company_fundamentals',
  'get_price_history',
  'get_news',
  'list_ipos',
  'get_ipo',
  'get_indices',
  'call_platform_api',
]);

/** What the live line says while this tool runs. */
const RUNNING_PHRASES: Record<string, string> = {
  search_context: 'Searching filings, news and your notes…',
  web_search: 'Searching the web…',
  fetch_page: 'Reading the page…',
  find_ipo_pages: 'Looking for the IPO pages…',
  list_notes: 'Listing your notes…',
  get_note: 'Reading your note…',
  search_symbols: 'Finding the stock…',
  get_quote: 'Fetching the live quote…',
  get_company_fundamentals: 'Fetching fundamentals…',
  get_price_history: 'Reading the price history…',
  get_news: 'Reading the latest news…',
  list_ipos: 'Checking IPO data…',
  get_ipo: 'Checking IPO data…',
  call_platform_api: 'Looking at your portfolio data…',
  run_screener: 'Running the screener…',
};

const STAGE_TEXT: Record<Exclude<ActivityStage, 'tool' | 'researching'>, string> = {
  thinking: 'Thinking it through…',
  writing: 'Writing the answer…',
};

export function toolName(type: string): string {
  return type.replace(/^tool-/, '');
}

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name.replace(/_/g, ' ');
}

const TOOL_NOUNS: Record<string, string> = {
  search_context: 'knowledge base search',
  web_search: 'web search',
  fetch_page: 'web page fetch',
  find_ipo_pages: 'IPO page lookup',
  list_notes: 'notes list',
  get_note: 'note lookup',
  search_symbols: 'symbol lookup',
  get_quote: 'live quote',
  get_company_fundamentals: 'company fundamentals',
  get_price_history: 'price history',
  get_news: 'news headlines',
  list_ipos: 'IPO listings',
  get_ipo: 'IPO details',
  get_indices: 'market indices',
  run_screener: 'screener run',
  get_screener_options: 'screener options',
  validate_ipo_metrics: 'IPO maths check',
  call_platform_api: 'platform data',
  [LOAD_SKILL_TOOL]: 'workflow skill',
  [LIST_SKILLS_TOOL]: 'saved skills',
};

/** Short noun phrase for verification/error notices where past-tense `toolLabel` reads awkwardly (#754). */
export function toolNoun(name: string): string {
  return TOOL_NOUNS[name] ?? name.replace(/_/g, ' ');
}

/** True for a tool part that belongs in the activity list (not a question, a card, a holding proposal or a memory chip). */
export function isActivityPart(type: string, isCard: (type: string) => boolean): boolean {
  if (!type.startsWith('tool-')) return false;
  const name = toolName(type);
  return (
    name !== ASK_USER_TOOL &&
    name !== HOLDING_PROPOSAL_TOOL &&
    name !== SKILL_CREATE_TOOL &&
    name !== SKILL_UPDATE_TOOL &&
    name !== REMEMBER_TOOL &&
    name !== FORGET_TOOL &&
    !isCard(type)
  );
}

const finished = (state: string | undefined) => state === 'output-available' || state === 'output-error';

export function toolCalls(parts: readonly PartLike[], isCard: (type: string) => boolean): ToolCall[] {
  return parts
    .filter((p) => isActivityPart(p.type, isCard))
    .map((p) => ({ name: toolName(p.type), label: toolLabel(toolName(p.type)), running: !finished(p.state), failed: p.state === 'output-error' }));
}

/** The same tool called several times becomes one row with a count; order follows first use. */
export function groupCalls(calls: readonly ToolCall[]): ToolGroup[] {
  const groups = new Map<string, ToolGroup>();
  for (const c of calls) {
    const prev = groups.get(c.name);
    groups.set(c.name, {
      name: c.name,
      label: c.label,
      count: (prev?.count ?? 0) + 1,
      running: (prev?.running ?? false) || c.running,
      failed: (prev?.failed ?? false) || c.failed,
    });
  }
  return [...groups.values()];
}

/** "Used 6 tools", or "Used 1 tool". */
export function summaryText(calls: readonly ToolCall[]): string {
  return `Used ${calls.length} tool${calls.length === 1 ? '' : 's'}`;
}

/** The stage of a reply that is still streaming: what the user should see Mitra doing. */
export function stageOf(parts: readonly PartLike[], isCard: (type: string) => boolean): ActivityStage {
  const calls = toolCalls(parts, isCard);
  const running = calls.filter((c) => c.running).at(-1);
  if (running) return RESEARCH_TOOLS.has(running.name) ? 'researching' : 'tool';
  const hasText = parts.some((p) => p.type === 'text' && (p.text ?? '').length > 0);
  return hasText ? 'writing' : 'thinking';
}

/** The one line shown beside the avatar while Mitra works. */
export function stageText(stage: ActivityStage, parts: readonly PartLike[], isCard: (type: string) => boolean): string {
  if (stage === 'thinking' || stage === 'writing') return STAGE_TEXT[stage];
  const running = toolCalls(parts, isCard).filter((c) => c.running).at(-1);
  return (running && RUNNING_PHRASES[running.name]) ?? (running ? `${running.label}…` : STAGE_TEXT.thinking);
}
