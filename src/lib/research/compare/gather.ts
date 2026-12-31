// Loads what the head-to-head report needs (#394): for each company its profile, ratios, annual sales and operating profit, and its
// row in the data service (growth, debt, price to book). The data service is passed in so this tests without a network. A figure
// the data lacks stays null, and a company that cannot be found is reported by name, never silently dropped. A read the service did not answer throws.

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import type { CompanyOut, LineItemOut, RatioOut } from '@/lib/dashboard/fundamentalsApi';
import type { ScreenerFilters, ScreenerPage, ScreenerResultRow } from '@/lib/dashboard/screenerSchema';
import { buildCompanyData } from '../companyData';
import type { ResolvedSymbol } from '../resolveSymbol';
import type { CompareCompany } from './analysis';

export interface CompareGetters {
  readonly resolve: (raw: string) => Promise<ResolvedSymbol | null>;
  readonly company: (symbol: string) => Promise<CompanyOut | null>;
  readonly ratios: (symbol: string) => Promise<RatioOut[] | null>;
  readonly profitAndLoss: (symbol: string) => Promise<LineItemOut[] | null>;
  readonly page: (filters: ScreenerFilters) => Promise<ScreenerPage>;
}

export const MIN_COMPANIES = 2;
export const MAX_COMPANIES = 4;

export type GatherResult = { readonly companies: readonly CompareCompany[] } | { readonly unknown: readonly string[] };

/** The company's screener row, or null when it has none. An unanswered lookup throws: it is not a company without figures. */
const rowFor = async (g: CompareGetters, symbol: string): Promise<ScreenerResultRow | null> => {
  const page = await g.page({ q: symbol, board: 'all', limit: 10 });
  if (page.unavailable) throw new DataServiceUnavailableError('/screener');
  return page.rows.find((r) => r.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
};

async function load(g: CompareGetters, resolved: ResolvedSymbol): Promise<CompareCompany> {
  const [company, ratios, pl, row] = await Promise.all([g.company(resolved.symbol), g.ratios(resolved.symbol), g.profitAndLoss(resolved.symbol), rowFor(g, resolved.symbol)]);
  const data = buildCompanyData({ symbol: resolved.symbol, name: resolved.name, ratios, profitAndLoss: pl, shareholding: null });
  const r = data.ratios;
  return {
    symbol: resolved.symbol,
    name: resolved.name,
    sector: company?.sector ?? row?.sector ?? null,
    industry: company?.industry ?? row?.industry ?? null,
    marketCap: row?.market_cap ?? r['Market Cap'] ?? null,
    pe: row?.pe ?? r['Stock P/E'] ?? null,
    pb: row?.pb ?? null,
    roce: row?.roce ?? r['ROCE'] ?? null,
    roe: row?.roe ?? r['ROE'] ?? null,
    debtToEquity: row?.debt_to_equity ?? null,
    bookValue: row?.book_value ?? null,
    dividendYield: row?.dividend_yield ?? r['Dividend Yield'] ?? null,
    salesCagr3y: row?.sales_growth_3y_cagr ?? null,
    profitCagr3y: row?.profit_growth_3y_cagr ?? null,
    annual: data.annual,
  };
}

/** The companies typed, resolved and loaded in the order given (each once); or the names that match no listed company. */
export async function gatherCompareInputs(typed: readonly string[], g: CompareGetters): Promise<GatherResult> {
  // A lookup the data service did not answer is not an unknown company.
  const resolved = await Promise.all(
    typed.map((raw) =>
      g.resolve(raw).catch((err: unknown) => {
        if (err instanceof DataServiceUnavailableError) throw err;
        return null;
      })
    )
  );
  const unknown = typed.filter((_, i) => resolved[i] === null);
  if (unknown.length > 0) return { unknown };
  const seen = new Set<string>();
  const distinct = (resolved as ResolvedSymbol[]).filter((r) => !seen.has(r.symbol) && seen.add(r.symbol));
  return { companies: await Promise.all(distinct.map((r) => load(g, r))) };
}
