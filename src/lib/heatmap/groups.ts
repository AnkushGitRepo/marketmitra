import { getJsonOrThrow } from '@/lib/dashboard/fundamentalsApi';
import type { GroupId } from './types';

/** Our own groups from the screener's market values. They are not the NSE indices and must not be labelled as them. */
const GROUPS: Record<GroupId, { readonly sector: string | null; readonly size: number }> = {
  top100: { sector: null, size: 100 },
  banks: { sector: 'Banks', size: 25 },
  it: { sector: 'IT - Software', size: 25 },
  pharma: { sector: 'Pharmaceuticals & Biotechnology', size: 25 },
  auto: { sector: 'Automobiles', size: 25 },
};

const REVALIDATE_SECONDS = 3600;

export async function groupMembers(id: GroupId): Promise<string[]> {
  const { sector, size } = GROUPS[id];
  const query = new URLSearchParams({ sort_by: 'market_cap', order: 'desc', limit: String(size), ...(sector ? { sector } : {}) });
  const rows = await getJsonOrThrow<unknown>(`/screener?${query}`, REVALIDATE_SECONDS);
  const symbols = (Array.isArray(rows) ? rows : []).flatMap((row: unknown) => {
    const symbol = (row as { symbol?: unknown } | null)?.symbol;
    return typeof symbol === 'string' && symbol ? [symbol] : [];
  });
  if (symbols.length === 0) throw new Error(`No companies for group ${id}`);
  return symbols;
}
