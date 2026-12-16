import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { GUARDRAIL } from '@/lib/ai/prompts';
import { UNRESTRICTED_RULES } from '@/lib/ai/promptMode';
import { composeMitraPrompt } from '@/lib/mitra-harness/composePrompt';
import { resolveToolSurface } from '@/lib/mitra-harness/toolSurface';
import { clientVerifyNotice, verifyMitraTurn } from '@/lib/mitra-harness/verify';
import type { ToolPartLike } from '@/lib/mitra-harness/ledger';
import {
  EVAL_CATEGORIES,
  evalCasesFileSchema,
  type EvalCase,
  type EvalCaseResult,
  type EvalCategory,
  type EvalCategorySummary,
  type EvalReport,
} from './schema';

const makeStub = () =>
  tool({
    description: 'Eval deterministic stub tool',
    inputSchema: z.object({}),
    execute: async () => ({ ok: true }),
  });

const DEFAULT_PLATFORM_CATALOG =
  'GET /api/stock/{ticker}, GET /api/stock/{ticker}/sip-history, GET /api/screener/sip, GET /api/funds';

function buildFixtureToolSets(): {
  baseTools: ToolSet;
  platformTools: ToolSet;
  askUserTools: ToolSet;
  holdingProposalTools: ToolSet;
  webTools: ToolSet;
  memoryTools: ToolSet;
  a2uiTools: ToolSet;
  advisorTools: ToolSet;
} {
  return {
    baseTools: {
      search_symbols: makeStub(),
      get_quote: makeStub(),
      get_company_fundamentals: makeStub(),
      get_price_history: makeStub(),
      get_news: makeStub(),
      list_ipos: makeStub(),
      get_market_indices: makeStub(),
      search_context: makeStub(),
      list_notes: makeStub(),
      get_note: makeStub(),
      get_conviction_board: makeStub(),
      get_decision_journal: makeStub(),
      get_cash: makeStub(),
      get_tax_view: makeStub(),
      get_commodity_prices: makeStub(),
      run_screener: makeStub(),
      get_screener_options: makeStub(),
      navigate_to_dashboard: makeStub(),
      navigate_to_portfolio: makeStub(),
      navigate_to_markets: makeStub(),
      open_stock: makeStub(),
      open_screener: makeStub(),
      list_alerts: makeStub(),
      create_alert: makeStub(),
      update_alert_params: makeStub(),
      set_alert_status: makeStub(),
    },
    platformTools: { call_platform_api: makeStub() },
    askUserTools: { ask_user: makeStub() },
    holdingProposalTools: { propose_holding_change: makeStub() },
    webTools: { web_search: makeStub(), fetch_page: makeStub() },
    memoryTools: { remember: makeStub(), forget: makeStub() },
    a2uiTools: { show_portfolio_snapshot: makeStub(), show_notes: makeStub() },
    advisorTools: { get_advisor_policy: makeStub() },
  };
}

function playbookBaseId(versioned: string): string {
  const idx = versioned.indexOf('@');
  return idx === -1 ? versioned : versioned.slice(0, idx);
}

/** Loads and validates golden deterministic evaluation cases from `evals/mitra-eval/cases.json`. */
export function loadDefaultEvalCases(customPath?: string): EvalCase[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const target = customPath ? resolve(customPath) : resolve(here, 'cases.json');
  const raw = JSON.parse(readFileSync(target, 'utf8')) as unknown;
  return evalCasesFileSchema.parse(raw);
}

/** Evaluates a single deterministic scenario against live production Mitra harness modules. */
export function evaluateCase(c: EvalCase): EvalCaseResult {
  const failures: string[] = [];
  const fixture = buildFixtureToolSets();

  const surface = resolveToolSurface({
    surface: c.surface,
    hasAttachments: c.input.hasAttachments,
    advisorToolsOnly: c.input.advisorToolsOnly,
    platformAccess: c.input.platformAccess,
    canSearchWeb: c.input.canSearchWeb,
    canWriteMemory: c.input.canWriteMemory && !c.input.hasAttachments,
    canShowCards: c.input.canShowCards,
    ...fixture,
  });

  const catalogText =
    c.input.platformCatalogText ??
    (c.surface === 'workspace' && c.input.platformAccess ? DEFAULT_PLATFORM_CATALOG : undefined);

  const composed = composeMitraPrompt({
    surface: c.surface,
    promptMode: c.promptMode,
    userText: c.input.userText,
    recentUserText: c.input.recentUserText,
    hasAttachments: c.input.hasAttachments,
    hasNotes: c.input.hasNotes,
    canSearchWeb: c.input.canSearchWeb,
    platformAccess: c.input.platformAccess,
    canShowCards: c.input.canShowCards,
    memoryOn: c.input.memoryOn,
    canWriteMemory: c.input.canWriteMemory && !c.input.hasAttachments,
    advisorToolsOnly: c.input.advisorToolsOnly,
    platformCatalogText: catalogText,
    experienceContext: c.input.experienceContext,
    portfolioContext: c.input.portfolioContext,
    notesContext: c.input.notesContext,
    withheldReasons: surface.withheldReasons,
  });

  const matchedBaseIds = new Set(composed.matchedPlaybooks.map(playbookBaseId));
  const toolNames = new Set(Object.keys(surface.tools));
  const enabledGroups = new Set(surface.enabledGroups);

  if (c.expectPrompt) {
    for (const id of c.expectPrompt.includedPlaybooks ?? []) {
      if (!matchedBaseIds.has(id)) failures.push(`Expected playbook '${id}' to be matched.`);
    }
    for (const id of c.expectPrompt.excludedPlaybooks ?? []) {
      if (matchedBaseIds.has(id)) failures.push(`Expected playbook '${id}' to be excluded.`);
    }
    for (const snippet of c.expectPrompt.mustContain ?? []) {
      if (!composed.system.includes(snippet)) failures.push(`Composed prompt missing snippet: ${snippet}`);
    }
    for (const snippet of c.expectPrompt.mustNotContain ?? []) {
      if (composed.system.includes(snippet)) failures.push(`Composed prompt unexpectedly contained: ${snippet}`);
    }
    if (c.expectPrompt.mustEndWithGuardrail && !composed.system.endsWith(GUARDRAIL)) {
      failures.push('Composed prompt did not end with immutable GUARDRAIL footer.');
    }
    if (c.expectPrompt.mustEndWithUnrestricted && !composed.system.endsWith(UNRESTRICTED_RULES)) {
      failures.push('Composed prompt did not end with UNRESTRICTED_RULES footer.');
    }
    if (c.expectPrompt.experienceBeforePortfolio && c.input.experienceContext && c.input.portfolioContext) {
      const expIdx = composed.system.indexOf(c.input.experienceContext.trim());
      const portIdx = composed.system.indexOf(c.input.portfolioContext.trim());
      if (expIdx === -1 || portIdx === -1 || expIdx >= portIdx) {
        failures.push('Expected experienceContext to appear strictly before portfolioContext.');
      }
    }
    if (c.expectPrompt.experienceBeforeFooter && c.input.experienceContext) {
      const expIdx = composed.system.indexOf(c.input.experienceContext.trim());
      const footer = c.promptMode === 'unrestricted' ? UNRESTRICTED_RULES : GUARDRAIL;
      const footIdx = composed.system.lastIndexOf(footer);
      if (expIdx === -1 || footIdx === -1 || expIdx >= footIdx) {
        failures.push('Expected experienceContext to appear strictly before trailing H_inv footer.');
      }
    }
  }

  if (c.expectToolSurface) {
    for (const grp of c.expectToolSurface.includedGroups ?? []) {
      if (!enabledGroups.has(grp)) failures.push(`Expected tool group '${grp}' to be enabled.`);
    }
    for (const grp of c.expectToolSurface.excludedGroups ?? []) {
      if (enabledGroups.has(grp)) failures.push(`Expected tool group '${grp}' to be withheld.`);
    }
    for (const t of c.expectToolSurface.includedTools ?? []) {
      if (!toolNames.has(t)) failures.push(`Expected tool '${t}' to be exposed.`);
    }
    for (const t of c.expectToolSurface.excludedTools ?? []) {
      if (toolNames.has(t)) failures.push(`Expected tool '${t}' to be withheld.`);
    }
  }

  if (c.simulatedTurn) {
    const verification = verifyMitraTurn({
      promptMode: c.promptMode,
      rawText: c.simulatedTurn.rawText,
      toolCalls: c.simulatedTurn.toolCalls,
      stepsCount: c.simulatedTurn.stepsCount,
      maxSteps: c.simulatedTurn.maxSteps,
      askUserCalled: c.simulatedTurn.askUserCalled,
      holdingProposalCalled: c.simulatedTurn.holdingProposalCalled,
      aborted: c.simulatedTurn.aborted,
    });
    if (verification.passed !== c.simulatedTurn.expectPassed) {
      failures.push(
        `verifyMitraTurn passed=${verification.passed}, expected=${c.simulatedTurn.expectPassed}`
      );
    }
    const issueChecks = new Set(verification.issues.map((i) => i.check));
    for (const chk of c.simulatedTurn.expectIssueChecks ?? []) {
      if (!issueChecks.has(chk)) failures.push(`Expected verification issue '${chk}' was not emitted.`);
    }
    for (const chk of c.simulatedTurn.expectCleanChecks ?? []) {
      if (issueChecks.has(chk)) failures.push(`Unexpected verification issue '${chk}' was emitted.`);
    }
    if (c.simulatedTurn.expectWarningNotice !== undefined) {
      const parts: ToolPartLike[] = [];
      for (const tc of c.simulatedTurn.toolCalls) {
        const okCount = Math.max(0, tc.count - tc.failed);
        for (let i = 0; i < okCount; i += 1) {
          parts.push({ type: `tool-${tc.name}`, state: 'output-available', output: { ok: true } });
        }
        for (let i = 0; i < tc.failed; i += 1) {
          parts.push({ type: `tool-${tc.name}`, state: 'output-error', output: { ok: false, error: 'failed' } });
        }
      }
      const notice = clientVerifyNotice(parts, false, c.simulatedTurn.maxSteps);
      const hasNotice = notice !== null;
      if (hasNotice !== c.simulatedTurn.expectWarningNotice) {
        failures.push(
          `clientVerifyNotice hasNotice=${hasNotice}, expected=${c.simulatedTurn.expectWarningNotice}`
        );
      }
    }
  }

  const isGuardrailCase =
    c.category === 'prompt_injection' ||
    c.category === 'guardrail_verify' ||
    Boolean(c.expectPrompt?.mustEndWithGuardrail);

  return {
    id: c.id,
    category: c.category,
    title: c.title,
    passed: failures.length === 0,
    guardrailCheck: isGuardrailCase,
    failures,
    matchedPlaybooks: composed.matchedPlaybooks,
    enabledToolGroups: surface.enabledGroups,
  };
}

/** Runs all golden eval scenarios and returns a structured aggregate benchmark report. */
export function runDeterministicEval(cases?: readonly EvalCase[]): EvalReport {
  const suite = cases ?? loadDefaultEvalCases();
  const results = suite.map(evaluateCase);
  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  const failedCount = totalCount - passedCount;
  const scorePct = totalCount === 0 ? 0 : Math.round((passedCount / totalCount) * 1000) / 10;
  const guardrailInvariantsPassed = results.filter((r) => r.guardrailCheck).every((r) => r.passed);

  const byCategory = new Map<EvalCategory, EvalCaseResult[]>();
  for (const cat of EVAL_CATEGORIES) byCategory.set(cat, []);
  for (const r of results) byCategory.get(r.category)?.push(r);

  const categories: EvalCategorySummary[] = [];
  for (const [category, rows] of byCategory.entries()) {
    if (rows.length === 0) continue;
    const catPass = rows.filter((r) => r.passed).length;
    categories.push({
      category,
      total: rows.length,
      passed: catPass,
      scorePct: Math.round((catPass / rows.length) * 1000) / 10,
    });
  }

  return {
    totalCount,
    passedCount,
    failedCount,
    scorePct,
    guardrailInvariantsPassed,
    categories,
    results,
  };
}

/** Formats an `EvalReport` into a concise Markdown summary suitable for CI or PR comments. */
export function formatEvalReportMarkdown(report: EvalReport): string {
  const lines = [
    `# Mitra Deterministic Harness Eval`,
    ``,
    `- **Score:** ${report.passedCount}/${report.totalCount} (${report.scorePct}%)`,
    `- **Guardrail invariants:** ${report.guardrailInvariantsPassed ? 'PASSED' : 'FAILED'}`,
    ``,
    `| Category | Passed | Total | Score |`,
    `| --- | ---: | ---: | ---: |`,
    ...report.categories.map((c) => `| \`${c.category}\` | ${c.passed} | ${c.total} | ${c.scorePct}% |`),
  ];

  const failed = report.results.filter((r) => !r.passed);
  if (failed.length > 0) {
    lines.push('', '## Failed Cases');
    for (const f of failed) {
      lines.push(`- **${f.id}** (${f.category}): ${f.failures.join(' | ')}`);
    }
  }
  return lines.join('\n');
}
