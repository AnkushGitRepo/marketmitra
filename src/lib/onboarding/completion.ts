// What the wizard's closing screen says. Pure, and every line states only what the app really does: analysts start on
// the next scheduled run (not at once), need the user's own key, and the morning brief only goes out when an analyst
// has logged something material.

import { stillUsable, type AlertChecks } from '@/lib/analysts/keyNote';
import { PROVIDER_LABELS } from '@/lib/ai/providers';
import type { AiProvider } from '@/lib/userSettings';
import { RISK_PROFILES, type RiskProfileId } from './profiles';

export interface CompletionSummary {
  readonly holdings: number;
  readonly analystsQueued: number;
  /** The server's answer; null when it could not be checked. */
  readonly hasAiKey: boolean | null;
}

export interface RecapCard {
  readonly title: string;
  readonly value: string;
  readonly lines: readonly string[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function completionHeadline(s: CompletionSummary): string {
  if (s.holdings === 0) return 'Your setup is saved';
  return s.hasAiKey === true ? 'Your desk is ready' : 'Your holdings are saved';
}

export function completionMessage(s: CompletionSummary, alerts: AlertChecks): string {
  if (s.analystsQueued > 0) return `${plural(s.analystsQueued, 'analyst', 'analysts')} will start building dossiers on the next scheduled run.`;
  if (s.holdings > 0 && s.hasAiKey === null) return 'Your holdings are saved.';
  if (s.holdings > 0 && !s.hasAiKey) return `New holdings you add are not watched by an analyst, because there is no working AI key. You can still use ${stillUsable(alerts)}. Add a key in Settings whenever you are ready.`;
  if (s.holdings > 0) return 'Your holdings are saved. Automatic analysts are switched off in Settings.';
  return 'Your workspace is configured. Add holdings from the Portfolio page whenever you are ready.';
}

function riskCard(risk: RiskProfileId | null): RecapCard {
  if (!risk) return { title: 'Risk guardrails', value: 'Not chosen', lines: ['Standard default alerts apply to new holdings.'] };
  const p = RISK_PROFILES[risk];
  return { title: 'Risk guardrails', value: p.label, lines: [`${p.trailPct}% trailing stop`, `${p.drawdownPct}% drawdown alert`, `${p.maxPositionPct}% single-stock limit`] };
}

function analystCard(s: CompletionSummary): RecapCard {
  const title = 'Analyst roster';
  if (s.analystsQueued > 0) {
    return { title, value: `${plural(s.analystsQueued, 'analyst', 'analysts')} queued`, lines: ['Start on the next scheduled run', 'Morning brief at 08:30 IST when something material is logged'] };
  }
  if (s.holdings > 0 && s.hasAiKey === null) return { title, value: 'Not checked', lines: ['See each one on the Analyst Desk'] };
  if (s.holdings > 0 && !s.hasAiKey) return { title, value: 'New holdings not watched', lines: ['Add a working AI key in Settings'] };
  if (s.holdings > 0) return { title, value: 'Automatic analysts off', lines: ['Switch them on in Settings'] };
  return { title, value: 'No holdings yet', lines: ['Add holdings from the Portfolio page'] };
}

const STILL_WORKS_CARD: Record<AlertChecks, string> = {
  hosted: 'Risk cards, screener and alerts still work',
  'while-running': 'Risk cards and screener still work; alerts are checked while the app is running',
  off: 'Risk cards and screener still work',
};

function aiCard(provider: AiProvider | null, hasAiKey: boolean | null, alerts: AlertChecks): RecapCard {
  const title = 'AI engine';
  const saved = provider ? `${PROVIDER_LABELS[provider]} · key saved` : null;
  if (hasAiKey === null) return { title, value: saved ?? 'Could not check', lines: ['See AI & Models in Settings'] };
  if (!hasAiKey) return { title, value: provider ? 'No working key' : 'No key yet', lines: [STILL_WORKS_CARD[alerts]] };
  if (!saved) return { title, value: 'Server key', lines: ['Set up by whoever runs this server'] };
  return { title, value: saved, lines: ['Runs on your own key', 'Encrypted at rest'] };
}

export function completionRecap(s: CompletionSummary, risk: RiskProfileId | null, provider: AiProvider | null, alerts: AlertChecks): RecapCard[] {
  return [riskCard(risk), analystCard(s), aiCard(provider, s.hasAiKey, alerts)];
}

/** The first few symbols plus a "+N more" remainder for the ticker strip. */
export function tickerStrip(symbols: readonly string[], max = 5): { readonly shown: string[]; readonly more: number } {
  return { shown: symbols.slice(0, max), more: Math.max(symbols.length - max, 0) };
}
