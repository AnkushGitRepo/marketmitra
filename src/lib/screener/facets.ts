// Which sector and industry lists the screener's dropdowns show for the chosen board and sector (#686). Pure: no I/O.

import type { ScreenerBoard, ScreenerFacets } from '@/lib/dashboard/screenerSchema';

/** The query for the lists of this choice, or null when the page was already rendered with them (no sector, all boards). */
export function facetsQuery(sector: string, board: ScreenerBoard): string | null {
  if (!sector && board === 'all') return null;
  return new URLSearchParams(sector ? { sector, board } : { board }).toString();
}

export interface FacetsReply {
  readonly query: string;
  /** Null when that request failed. */
  readonly facets: ScreenerFacets | null;
}

interface Selected {
  readonly sector: string;
  readonly industry: string;
}

/** A select whose value is missing from its options shows something else, so the chosen name stays listed. */
const withSelected = (names: string[], selected: string): string[] =>
  !selected || names.includes(selected) ? names : [...names, selected].sort();

export function facetsFor(base: ScreenerFacets, reply: FacetsReply | null, query: string | null, selected: Selected): ScreenerFacets {
  if (query === null) return base;
  // Until the reply for this choice arrives, keep what was on screen.
  const known = reply?.facets ?? base;
  if (reply?.query === query && !reply.facets) return { ...base, industries: [], industriesUnavailable: true };
  return {
    ...known,
    sectors: withSelected(known.sectors, selected.sector),
    industries: withSelected(known.industries, selected.industry),
  };
}
