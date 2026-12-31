import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, Suspense, type ReactNode } from 'react';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import FundPage from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  useRouter: () => ({ refresh: () => undefined }),
}));
const user = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => user.id }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: vi.fn(), resolveHasAiKey: vi.fn() }));
vi.mock('@/lib/funds/xrayServer', () => ({ loadHoldings: vi.fn(() => new Promise(() => undefined)), xrayInputHash: vi.fn() }));
vi.mock('@/lib/insights', () => ({ getCachedInsight: vi.fn() }));
vi.mock('@/components/funds/FundXRay', () => ({ FundXRay: () => null }));
vi.mock('@/components/stock/ConvictionButton', () => ({ ConvictionButton: () => null }));

/** The data service, answering the fund read with `fundStatus`; the fund list's filters stay cached, as in an outage. */
function service(fundStatus: number | 'unreachable') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/funds/facets')) return new Response(JSON.stringify({ categories: ['Equity'] }));
      if (fundStatus === 'unreachable') throw new TypeError('fetch failed');
      return new Response('{}', { status: fundStatus });
    })
  );
}

const open = (code: string) => FundPage({ params: Promise.resolve({ code }) });

function contains(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => contains(child, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return node.type === type || contains(node.props.children, type);
}

afterEach(() => vi.unstubAllGlobals());

describe('the fund page when its fund cannot be read (#1059)', () => {
  it.each(['unreachable', 500, 429] as const)('offers a retry, not "not found", when the service answers %s', async (status) => {
    service(status);
    expect(contains(await open('120503'), DataUnavailable)).toBe(true);
  });

  it('says not found only when the service says there is no such scheme', async () => {
    service(404);
    await expect(open('120503')).rejects.toThrow('NOT_FOUND');
  });
});

describe('the fund page while the holdings are slow (#692)', () => {
  it('does not wait for them before showing the fund', async () => {
    user.id = 'local';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const fund = { scheme_code: 120503, base_name: 'A Fund', fund_house: 'A Mutual Fund', category: 'Equity' };
        return new Response(JSON.stringify(/\/(nav|peers)/.test(input) ? [] : fund));
      })
    );
    const page = await open('120503');
    user.id = null;
    expect(contains(page, Suspense)).toBe(true);
  }, 2000);
});
