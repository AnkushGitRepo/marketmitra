import { z } from 'zod';
import type { AlertType } from './types';

// Wire-shape validation for the /api/alerts routes (ADR 0014 §5, §6).

// The ticker characters of lib/stock/ticker.ts, plus what index names need: a leading ^ and single spaces.
const SYMBOL_PATTERN = /^\^?[A-Za-z0-9&._-]+( [A-Za-z0-9&._-]+)*$/;
const symbolSchema = z.string().trim().min(1).max(20).regex(SYMBOL_PATTERN, 'Enter a valid symbol.').toUpperCase();

/** One line naming the first bad field, for a route's `error`. */
export function validationMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request.';
  const field = issue.path.join('.');
  return field ? `${field}: ${issue.message}` : issue.message;
}

export const priceThresholdParamsSchema = z.object({
  direction: z.enum(['above', 'below']),
  threshold: z.number().positive(),
});

export const percentMoveParamsSchema = z.object({
  direction: z.enum(['up', 'down', 'either']),
  pct: z.number().positive().max(100),
});

export const week52BreachParamsSchema = z.object({
  edge: z.enum(['high', 'low']),
  withinPct: z.number().min(0).max(50).optional(),
});

export const portfolioPnlParamsSchema = z.object({
  metric: z.enum(['total_value', 'unrealized_pnl', 'unrealized_pnl_pct']),
  direction: z.enum(['above', 'below']),
  threshold: z.number(),
});

export const trailingStopParamsSchema = z.object({
  trailPct: z.number().positive().max(50),
});

export const cumulativeDrawdownParamsSchema = z.object({
  windowSessions: z.number().int().min(2).max(20),
  pct: z.number().positive().max(100),
});

export const ipoWatchParamsSchema = z.object({
  triggers: z.object({
    opens: z.boolean(),
    lastDay: z.boolean(),
    allotmentListing: z.boolean(),
  }),
  gmpThresholdPct: z.number().positive().max(500).optional(),
  ipoType: z.enum(['all', 'mainboard']),
});

export const ipoAlertParamsSchema = z.object({
  ipoSlug: z.string().trim().min(1).max(160),
  trigger: z.enum(['opens', 'last_day', 'allotment_listing', 'gmp_threshold']),
  gmpThresholdPct: z.number().positive().max(500).optional(),
  gmpThresholdAbs: z.number().optional(),
});

export const valuationPeParamsSchema = z.object({
  maxPe: z.number().positive().max(1000),
});

export const navThresholdParamsSchema = z.object({
  schemeCode: z.number().int().positive().max(2_147_483_647),
  fundName: z.string().trim().min(1).max(160),
  direction: z.enum(['above', 'below']),
  threshold: z.number().positive(),
});

const levelList = z.array(z.number().positive().max(10_000)).max(6);

export const portfolioRulesParamsSchema = z.object({
  profitMilestonesPct: levelList,
  // A loss can be at most 100% below cost.
  costDrawdownPct: z.array(z.number().positive().max(100)).max(6),
  maxPositionWeightPct: z.number().positive().max(100).nullable(),
  week52High: z.boolean(),
});

/** The params validator for a given alert type — used by POST (via the
 * discriminated union below) and by PATCH (which knows the type only after
 * loading the existing alert). */
export function paramsSchemaForType(type: AlertType) {
  switch (type) {
    case 'price_threshold':
      return priceThresholdParamsSchema;
    case 'percent_move':
      return percentMoveParamsSchema;
    case 'week52_breach':
      return week52BreachParamsSchema;
    case 'portfolio_pnl':
      return portfolioPnlParamsSchema;
    case 'trailing_stop':
      return trailingStopParamsSchema;
    case 'cumulative_drawdown':
      return cumulativeDrawdownParamsSchema;
    case 'ipo_watch':
      return ipoWatchParamsSchema;
    case 'ipo':
      return ipoAlertParamsSchema;
    case 'portfolio_rules':
      return portfolioRulesParamsSchema;
    case 'valuation_pe':
      return valuationPeParamsSchema;
    case 'nav_threshold':
      return navThresholdParamsSchema;
  }
}

const commonCreateFields = z.object({
  note: z.string().trim().max(200).optional(),
  rearm: z.boolean().optional(),
  cooldownMinutes: z.number().int().min(5).max(1440).optional(),
});

// Deliberately NOT exposing `source` here: it must never come from a
// client-supplied request body (a user's own fetch could otherwise claim
// `source: 'mitra'` and slip past the Mitra-activity audit trail). The
// public POST /api/alerts route always creates with the store's default
// ('user'); the holding-add guardrail hook and Mitra's own tools call
// createAlert() directly, server-side, with an explicit source.

export const createAlertSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.literal('price_threshold'),
      symbol: symbolSchema,
      params: priceThresholdParamsSchema,
    }),
    z.object({
      type: z.literal('percent_move'),
      symbol: symbolSchema,
      params: percentMoveParamsSchema,
    }),
    z.object({
      type: z.literal('week52_breach'),
      symbol: symbolSchema,
      params: week52BreachParamsSchema,
    }),
    z.object({
      type: z.literal('portfolio_pnl'),
      // Optional: present = scoped to that one holding's P&L; absent = whole book.
      symbol: symbolSchema.nullish(),
      params: portfolioPnlParamsSchema,
    }),
    z.object({
      type: z.literal('trailing_stop'),
      symbol: symbolSchema,
      params: trailingStopParamsSchema,
    }),
    z.object({
      type: z.literal('cumulative_drawdown'),
      symbol: symbolSchema,
      params: cumulativeDrawdownParamsSchema,
    }),
    z.object({
      type: z.literal('ipo_watch'),
      symbol: z.null().optional(),
      params: ipoWatchParamsSchema,
    }),
    z.object({
      type: z.literal('ipo'),
      symbol: z.null().optional(),
      params: ipoAlertParamsSchema,
    }),
    z.object({
      type: z.literal('valuation_pe'),
      symbol: symbolSchema,
      params: valuationPeParamsSchema,
    }),
    z.object({
      type: z.literal('nav_threshold'),
      symbol: z.null().optional(),
      params: navThresholdParamsSchema,
    }),
    z.object({
      type: z.literal('portfolio_rules'),
      symbol: z.null().optional(),
      params: portfolioRulesParamsSchema,
    }),
  ])
  .and(commonCreateFields);

export const updateAlertSchema = z.object({
  note: z.string().trim().max(200).nullable().optional(),
  status: z.enum(['active', 'paused']).optional(),
  rearm: z.boolean().optional(),
  cooldownMinutes: z.number().int().min(5).max(1440).optional(),
  // Validated against the existing alert's type in the route handler.
  params: z.unknown().optional(),
});
