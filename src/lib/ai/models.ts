// Server only: the one way to get a model to call, so every call is counted and operator spend is checked (#577, ADR 0106).

import type { LanguageModel } from 'ai';
import { meteredModel } from '@/lib/costs/meter';
import { buildModel, type AiConfig } from './providers';

export function resolveModel(config: AiConfig): LanguageModel {
  const model = buildModel(config);
  return config.billTo ? meteredModel(model, config.billTo) : model;
}
