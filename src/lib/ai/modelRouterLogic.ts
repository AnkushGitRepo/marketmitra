import type { UserAiKeySecret, UserAiKeyView } from './keyVaultLogic';
import { PROVIDERS, type AiProvider, currentModelId } from './providerCatalog';

export type TaskIntent = 'quick_lookup' | 'deep_research' | 'portfolio_math' | 'skill_authoring';

export const TASK_INTENT_LABELS: Readonly<Record<TaskIntent, string>> = {
  quick_lookup: 'Quick Q&A',
  deep_research: 'Research',
  portfolio_math: 'Portfolio',
  skill_authoring: 'Skill Builder',
};

export type ModelCapabilityTier = 'reasoning' | 'balanced' | 'fast';

export interface RoutedTurnMetadata {
  readonly provider: AiProvider;
  readonly model: string;
  readonly modelLabel: string;
  readonly intent: TaskIntent;
  readonly intentLabel: string;
  readonly isAuto: boolean;
  readonly keyLabel: string;
  readonly failedOverFrom?: string;
}

export interface RoutedCandidate {
  readonly keyId: string | null;
  readonly keyLabel: string;
  readonly provider: AiProvider;
  readonly apiKey: string;
  readonly model: string;
  readonly modelLabel: string;
  readonly isAuto: boolean;
  readonly intent: TaskIntent;
}

export interface AvailableModelOption {
  /** Selection token passed back to `/api/mitra/conversations/[id]/messages`. */
  readonly selectionId: string;
  readonly provider: AiProvider;
  readonly model: string;
  readonly label: string;
  readonly tier: ModelCapabilityTier;
  readonly hint: string;
}

export interface AvailableProviderGroup {
  readonly provider: AiProvider;
  readonly label: string;
  readonly activeKeyCount: number;
  readonly totalKeyCount: number;
  readonly models: readonly AvailableModelOption[];
}

const PORTFOLIO_MATH_COMMANDS = new Set([
  '/portfolio-health',
  '/tax-harvest',
  '/stock-sip',
  '/add-holding',
]);

const RESEARCH_COMMANDS = new Set(['/ipo', '/earnings', '/compare', '/drawdown']);

/** Classifies a user turn into a routing intent tier. */
export function classifyTaskIntent(prompt: string, activeSlashCommand?: string | null): TaskIntent {
  const cmd = activeSlashCommand?.trim().toLowerCase() ?? '';
  if (cmd === '/create-skill') return 'skill_authoring';
  if (PORTFOLIO_MATH_COMMANDS.has(cmd)) return 'portfolio_math';
  if (RESEARCH_COMMANDS.has(cmd)) return 'deep_research';
  if (cmd === '/bullion') return 'quick_lookup';

  const text = prompt.trim();
  if (/create\s+(?:a\s+)?skill|update\s+(?:my\s+)?skill|skill\.md|\/\w+\s+skill/i.test(text)) {
    return 'skill_authoring';
  }
  if (/\b(portfolio|holdings?|tax|stcg|ltcg|capital\s+gains?|xirr|sip|rebalance|drawdown|allocation|skew)\b/i.test(text)) {
    return 'portfolio_math';
  }
  if (
    text.length > 220 ||
    /\b(compare|research|forensic|earnings|ipo|rhp|litigation|annual\s+report|valuation|dossier|concise\s+brief|deep\s+dive|filings?|quarterly\s+results?)\b/i.test(
      text
    )
  ) {
    return 'deep_research';
  }
  return 'quick_lookup';
}

/** Classifies a model id into reasoning / balanced / fast for capability-aware Auto routing. */
export function classifyModelTier(modelId: string): ModelCapabilityTier {
  const m = modelId.toLowerCase();
  if (/(flash-lite|haiku|(?<!ge)mini|luna|instant|small|8b|20b|conversations|flash\b)/i.test(m) && !/pro|ultra|max/i.test(m)) {
    return 'fast';
  }
  if (/(argon|carbon|pro|fable|opus|astra|reasoning|large|120b|550b|max|v4-pro|sarvam-105b$)/i.test(m)) {
    return 'reasoning';
  }
  return 'balanced';
}

function tierHint(tier: ModelCapabilityTier): string {
  if (tier === 'reasoning') return 'Deep research & complex briefs';
  if (tier === 'fast') return 'Fast quotes & quick Q&A';
  return 'Balanced analysis & tool calls';
}

/** Extracts a concise human-readable name from the provider catalog or raw model id. */
export function formatModelLabel(provider: AiProvider, modelId: string): string {
  const catalogMatch = PROVIDERS[provider].models.find((m) => m.value === modelId);
  if (catalogMatch) {
    const dashIdx = catalogMatch.label.indexOf(' — ');
    return dashIdx >= 0 ? catalogMatch.label.slice(0, dashIdx) : catalogMatch.label;
  }
  return modelId;
}

/** Selects the best model id on a given key for the requested intent in Auto mode. */
export function pickAutoModelForKey(key: Pick<UserAiKeySecret, 'provider' | 'model'>, intent: TaskIntent): string {
  const info = PROVIDERS[key.provider];
  const saved = key.model?.trim();
  const configured = saved ? currentModelId(key.provider, saved) : null;

  // If the user explicitly pinned a model on this key and it already matches the tier, respect it.
  if (configured) {
    const configuredTier = classifyModelTier(configured);
    if (intent === 'quick_lookup' && configuredTier === 'fast') return configured;
    if (intent !== 'quick_lookup' && configuredTier !== 'fast') return configured;
  }

  const catalogModels = info.models.filter((m) => !m.manualOnly);
  if (intent === 'deep_research' || intent === 'portfolio_math' || intent === 'skill_authoring') {
    const reasoning = catalogModels.find((m) => classifyModelTier(m.value) === 'reasoning');
    if (reasoning) return reasoning.value;
    const balanced = catalogModels.find((m) => classifyModelTier(m.value) === 'balanced');
    if (balanced) return balanced.value;
  } else {
    const fast = catalogModels.find((m) => classifyModelTier(m.value) === 'fast');
    if (fast) return fast.value;
  }

  return configured || info.defaultModel;
}

/** Ranks active keys ahead of cooling keys and filters out disabled/invalid/incompatible keys. */
function rankKeysForRouting(
  secrets: readonly UserAiKeySecret[],
  opts: { requiresFiles?: boolean; now?: Date }
): UserAiKeySecret[] {
  const now = opts.now ?? new Date();
  const eligible = secrets.filter((k) => {
    if (!k.isEnabled) return false;
    if (k.lastError === 'invalid_key') return false;
    if (opts.requiresFiles && !PROVIDERS[k.provider].files) return false;
    return true;
  });

  const active: UserAiKeySecret[] = [];
  const cooling: UserAiKeySecret[] = [];
  for (const k of eligible) {
    const isCooling = k.cooldownUntil !== null && k.cooldownUntil.getTime() > now.getTime();
    if (isCooling) cooling.push(k);
    else active.push(k);
  }

  active.sort((a, b) => a.priority - b.priority);
  cooling.sort((a, b) => (a.cooldownUntil?.getTime() ?? 0) - (b.cooldownUntil?.getTime() ?? 0) || a.priority - b.priority);
  return [...active, ...cooling];
}

function parseManualSelection(selection: string): { provider: AiProvider; model: string } | null {
  const trimmed = selection.trim();
  if (!trimmed || trimmed === 'auto') return null;
  if (trimmed.startsWith('provider:')) {
    const rest = trimmed.slice('provider:'.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return null;
    const prov = rest.slice(0, sep) as AiProvider;
    const model = currentModelId(prov, rest.slice(sep + 1).trim());
    if (prov in PROVIDERS && model) return { provider: prov, model };
  }
  return null;
}

/**
 * Builds an ordered list of `(key, model)` candidates for a turn.
 * Supports `'auto'` capability-aware routing as well as manual `'provider:<provider>:<model>'` selections.
 */
export function buildRouterCandidates(
  secrets: readonly UserAiKeySecret[],
  opts: {
    readonly selection?: string | null;
    readonly intent: TaskIntent;
    readonly requiresFiles?: boolean;
    readonly now?: Date;
  }
): RoutedCandidate[] {
  const ranked = rankKeysForRouting(secrets, { requiresFiles: opts.requiresFiles, now: opts.now });
  if (ranked.length === 0) return [];

  const manual = opts.selection ? parseManualSelection(opts.selection) : null;
  const out: RoutedCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (key: UserAiKeySecret, model: string, isAuto: boolean) => {
    const dedupe = `${key.id ?? key.provider}:${model}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({
      keyId: key.id || null,
      keyLabel: key.label,
      provider: key.provider,
      apiKey: key.apiKey,
      model,
      modelLabel: formatModelLabel(key.provider, model),
      isAuto,
      intent: opts.intent,
    });
  };

  if (manual) {
    const matchingProviderKeys = ranked.filter((k) => k.provider === manual.provider);
    for (const k of matchingProviderKeys) {
      pushCandidate(k, manual.model, false);
    }
    // If all keys for that provider fail, fall back to other providers' defaults rather than crashing mid-chat?
    // Keep manual override strict to the selected provider's keys (so user gets the provider they asked for).
    return out;
  }

  // Auto mode: primary intent-matched model on each active key, then fallback to each key's configured/default model.
  // For deep research / portfolio math, prioritize keys whose provider offers a reasoning tier model first when priorities tie or across providers.
  const orderedKeys = [...ranked].sort((a, b) => {
    const aCooling = a.cooldownUntil !== null && a.cooldownUntil.getTime() > (opts.now ?? new Date()).getTime();
    const bCooling = b.cooldownUntil !== null && b.cooldownUntil.getTime() > (opts.now ?? new Date()).getTime();
    if (aCooling !== bCooling) return aCooling ? 1 : -1;
    if (opts.intent !== 'quick_lookup') {
      const aTier = classifyModelTier(pickAutoModelForKey(a, opts.intent));
      const bTier = classifyModelTier(pickAutoModelForKey(b, opts.intent));
      const score = (t: ModelCapabilityTier) => (t === 'reasoning' ? 0 : t === 'balanced' ? 1 : 2);
      // Respect user priority first, only break ties or boost reasoning when priorities are equal.
      if (a.priority === b.priority && score(aTier) !== score(bTier)) {
        return score(aTier) - score(bTier);
      }
    }
    return a.priority - b.priority;
  });

  for (const k of orderedKeys) {
    const autoModel = pickAutoModelForKey(k, opts.intent);
    pushCandidate(k, autoModel, true);
    const fallbackModel = k.model?.trim() || PROVIDERS[k.provider].defaultModel;
    if (fallbackModel !== autoModel) {
      pushCandidate(k, fallbackModel, true);
    }
  }

  return out;
}

export type ProviderFailureKind = 'rate_limit' | 'invalid_key' | 'model_unavailable' | 'other';

/** Classifies a provider error for automatic key cooldown & failover decisions. */
export function classifyProviderFailure(err: unknown): ProviderFailureKind {
  const parts: string[] = [];
  let status: number | null = null;
  if (typeof err === 'string') parts.push(err);
  else if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    if (typeof e.statusCode === 'number') status = e.statusCode;
    else if (typeof e.status === 'number') status = e.status;
    if (typeof e.message === 'string') parts.push(e.message);
    if (typeof e.responseBody === 'string') parts.push(e.responseBody);
  }
  const msg = parts.join(' | ');
  const modelScoped = /\bmodel\b/i.test(msg);
  // The status code is the reliable signal; the text is only used when there is none, with word
  // boundaries so a request id or token count containing "403" cannot mark a good key invalid.
  if (status === 429) return 'rate_limit';
  if (status === 401) return 'invalid_key';
  if (status === 403) return modelScoped ? 'model_unavailable' : 'invalid_key';
  if (status === 404) return 'model_unavailable';
  if (/\b429\b|rate.?limit|quota|resource.?exhausted|too many requests/i.test(msg)) return 'rate_limit';
  if (/\b401\b|\b403\b|api[_ ]?key|unauthor|invalid.*credential|api key not valid/i.test(msg)) return 'invalid_key';
  if (/permission/i.test(msg)) return modelScoped ? 'model_unavailable' : 'invalid_key';
  if (/\b404\b|model.*not found|not_found|unsupported model/i.test(msg)) return 'model_unavailable';
  return 'other';
}

/** Builds grouped model options for the Composer selector pill from the user's stored key views. */
export function buildAvailableModelGroups(views: readonly UserAiKeyView[]): AvailableProviderGroup[] {
  const byProvider = new Map<AiProvider, UserAiKeyView[]>();
  for (const v of views) {
    if (!v.isEnabled || v.status === 'invalid' || v.status === 'undecryptable') continue;
    const list = byProvider.get(v.provider) ?? [];
    list.push(v);
    byProvider.set(v.provider, list);
  }

  const groups: AvailableProviderGroup[] = [];
  for (const [provider, list] of byProvider.entries()) {
    const info = PROVIDERS[provider];
    const seenModels = new Set<string>();
    const models: AvailableModelOption[] = [];

    // Include any custom model configured on the user's keys first if not in catalog.
    for (const k of list) {
      const m = k.model?.trim();
      if (m && !info.models.some((cm) => cm.value === m) && !seenModels.has(m)) {
        seenModels.add(m);
        const tier = classifyModelTier(m);
        models.push({
          selectionId: `provider:${provider}:${m}`,
          provider,
          model: m,
          label: m,
          tier,
          hint: tierHint(tier),
        });
      }
    }

    for (const cm of info.models.slice(0, 6)) {
      if (seenModels.has(cm.value)) continue;
      seenModels.add(cm.value);
      const tier = classifyModelTier(cm.value);
      models.push({
        selectionId: `provider:${provider}:${cm.value}`,
        provider,
        model: cm.value,
        label: formatModelLabel(provider, cm.value),
        tier,
        hint: tierHint(tier),
      });
    }

    groups.push({
      provider,
      label: info.label,
      activeKeyCount: list.filter((k) => k.status === 'active').length,
      totalKeyCount: list.length,
      models,
    });
  }

  return groups;
}
