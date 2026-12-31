// The real dependencies of the analyst engine (#128): Mongo, the fundamentals data, and the user's own AI key.

import { generateInsightObject, generateInsightText } from '@/lib/ai/generate';
import { generateWithSearch } from '@/lib/ai/research/generateWithSearch';
import { liveWebDeps } from '@/lib/ai/research/webTools';
import { readPreferences } from '@/lib/preferences/store';
import { collectingWebDeps } from './researchDeps';
import { loadSignalBundle } from '@/lib/ai/stockSignalsServer';
import { getUserAiConfig } from '@/lib/ai/userAiConfig';
import { getDocuments } from '@/lib/dashboard/fundamentalsApi';
import { deliverNotification, resolveChannels } from '@/lib/notifications/deliver';
import { logEvent } from '@/lib/system/eventLog';
import { dailyAiCap } from './capConfig';
import type { EngineDeps } from './engine';
import * as store from './store';

// The memo and journal replies are short JSON, but "thinking" models spend part of the budget reasoning (see #117).
const MAX_OUTPUT_TOKENS = 12000;
// A check about one event: a few searches and one or two pages, so a sweep of many analysts stays inside its time limit.
const CHECK_BUDGET = { maxSearches: 3, maxPages: 2 } as const;
const CHECK_STEPS = 7;

export function realDeps(): EngineDeps {
  return {
    now: () => new Date(),
    getAiConfig: (userId) => getUserAiConfig(userId),
    loadData: (symbol) => loadSignalBundle(symbol),
    loadDocuments: async (symbol) => (await getDocuments(symbol).catch(() => null))?.map((d) => ({ title: d.title, url: d.url })) ?? [],
    // Schema-constrained output first (a model can ignore a plain "reply with JSON" instruction); plain text if the provider cannot do it.
    generate: async (config, system, prompt, schema) => {
      const obj = await generateInsightObject(config, system, prompt, schema, { maxOutputTokens: MAX_OUTPUT_TOKENS });
      if (obj.ok) return { ok: true, text: JSON.stringify(obj.object), model: obj.model, finishReason: obj.finishReason };
      return generateInsightText(config, system, prompt, { maxOutputTokens: MAX_OUTPUT_TOKENS });
    },
    // Uses our own tools through the ADR 0111 chain (never the provider's built-in search: that skips the chain and the BSE/NSE rule and bills
    // the user's key per search), only when the user's Web search preference is on.
    research: async (config, system, prompt, userId) => {
      const prefs = await readPreferences(userId).catch(() => null);
      if (!prefs?.chat.webSearch) return { ok: false, error: 'Web search is switched off.', spent: false };
      const { deps, urls } = collectingWebDeps(liveWebDeps(userId));
      const run = await generateWithSearch(config, system, prompt, { preferKeyless: true, webDeps: deps, budget: CHECK_BUDGET, maxSteps: CHECK_STEPS, maxOutputTokens: MAX_OUTPUT_TOKENS });
      return run.ok ? { ok: true, text: run.text, model: run.model, urls: urls(), searches: run.searched.length } : { ok: false, error: run.error };
    },
    getMemory: store.getMemory,
    updateMemory: store.updateMemory,
    appendActivity: store.appendActivity,
    dailyCap: dailyAiCap,
    getUsage: (userId) => store.getUsage(userId),
    reserveCall: (userId, now, cap) => store.reserveCall(userId, cap, now),
    releaseCall: (userId, now) => store.releaseCall(userId, now),
    appendJournal: store.appendJournal,
    journaledKeys: store.journaledKeys,
    saveDossier: (userId, symbol, dossier, watch) => store.saveDossier(userId, symbol, dossier, watch),
    saveCheck: store.saveCheck,
    saveCriteria: store.saveCriteria,
    seedCriteria: store.seedCriteria,
    saveBreaches: store.saveBreaches,
    // The user's own alert channels, the same fan-out the price alerts use.
    notify: async (userId, payload) => {
      await deliverNotification(userId, { kind: 'alert', ...payload }, await resolveChannels(userId));
    },
    setStatus: (userId, symbol, status, note) => store.setStatus(userId, symbol, status, note).then(() => undefined),
    log: (e) => logEvent({ level: 'warn', ...e }),
  };
}
