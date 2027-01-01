// Server-side client for fundamentals-api `/funds` (ADR 0067), shared by the
// /funds pages and the /api/funds routes so neither can drift from the other.
// An unreachable service, or an answer of the wrong shape, returns null / [], the same "no data available, not a
// crash" contract as the rest of src/lib/dashboard. Only the `Strict` reads throw.

import type { z } from 'zod';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getJsonOrThrow } from '@/lib/dashboard/fundamentalsApi';
import { fundFacets, fundList, fundPage, fundPeerStats, fundRow, navSeries, uncountedFundPage } from './apiSchema';
import { buildFundsQuery, type FundFilters } from './params';
import type { FundDetail, FundFacets, FundPage, FundPeerStats, FundSummary, NavPoint, NavRange, UncountedFundPage } from './types';

// The data changes once a day (after AMFI publishes), so a short cache keeps filters feeling live.
const LIST_REVALIDATE_S = 300;
const DETAIL_REVALIDATE_S = 900;
const FACETS_REVALIDATE_S = 3600;

/** `getJsonOrThrow`, where a body of the wrong shape counts as no answer. */
async function readStrict<T>(path: string, revalidateSeconds: number, schema: z.ZodType): Promise<T | null> {
  const body = await getJsonOrThrow<unknown>(path, revalidateSeconds);
  if (body === null) return null;
  if (!schema.safeParse(body).success) throw new DataServiceUnavailableError(path);
  return body as T;
}

const read = <T>(path: string, revalidateSeconds: number, schema: z.ZodType): Promise<T | null> =>
  readStrict<T>(path, revalidateSeconds, schema).catch(() => null);

/** `withTotal: false` skips the count of matches, for a caller that already has it; `total` then means nothing. */
export function listFunds(filters: FundFilters): Promise<FundPage | null>;
export function listFunds(filters: FundFilters, options: { readonly withTotal: false }): Promise<UncountedFundPage | null>;
export function listFunds(filters: FundFilters, { withTotal = true } = {}): Promise<UncountedFundPage | null> {
  const query = [buildFundsQuery(filters), withTotal ? '' : 'with_total=false'].filter(Boolean).join('&');
  const schema = withTotal ? fundPage : uncountedFundPage;
  return read<UncountedFundPage>(query ? `/funds?${query}` : '/funds', LIST_REVALIDATE_S, schema);
}

export function getFund(schemeCode: number): Promise<FundDetail | null> {
  return read<FundDetail>(`/funds/${schemeCode}`, DETAIL_REVALIDATE_S, fundRow);
}

/** Like `getFund`, but throws when the data service does not answer; null then means only "no such scheme" (#1054). */
export function getFundStrict(schemeCode: number): Promise<FundDetail | null> {
  return readStrict<FundDetail>(`/funds/${schemeCode}`, DETAIL_REVALIDATE_S, fundRow);
}

/** The stored NAV series; `[]` means none stored yet, `null` means the data service did not answer. */
export function getFundNav(schemeCode: number, range: NavRange): Promise<NavPoint[] | null> {
  return read<NavPoint[]>(`/funds/${schemeCode}/nav?range=${range}`, DETAIL_REVALIDATE_S, navSeries);
}

/** Peer funds; `[]` means none, `null` means the data service did not answer. */
export function getFundPeers(schemeCode: number): Promise<FundSummary[] | null> {
  return read<FundSummary[]>(`/funds/${schemeCode}/peers`, DETAIL_REVALIDATE_S, fundList);
}

/** Median metrics across the full active peer group (#690), or `null` when unavailable. */
export function getFundPeerStats(schemeCode: number): Promise<FundPeerStats | null> {
  return read<FundPeerStats>(`/funds/${schemeCode}/peer-stats`, DETAIL_REVALIDATE_S, fundPeerStats);
}

export async function getFundFacets(): Promise<FundFacets> {
  return (
    (await read<FundFacets>('/funds/facets', FACETS_REVALIDATE_S, fundFacets)) ?? {
      categories: [],
      sub_categories: {},
      fund_houses: [],
      nav_as_of: null,
    }
  );
}
