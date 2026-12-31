import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, Suspense, type ReactNode } from 'react';
import { DataUnavailable } from '@/components/common/DataUnavailable';
import CompareFundsPage from './page';

const user = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => user.id }));
vi.mock('@/lib/funds/xrayServer', () => ({ loadHoldings: vi.fn(() => new Promise(() => undefined)) }));
vi.mock('@/components/funds/CompareAdd', () => ({ CompareAdd: () => null }));

/** The data service, answering each fund read with `status`; the list filters stay cached, as in an outage. */
function service(status: number) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input.endsWith('/funds/facets') ? new Response(JSON.stringify({ categories: ['Equity'] })) : new Response('{}', { status })
    )
  );
}

const open = (codes = '1,2') => CompareFundsPage({ searchParams: Promise.resolve({ codes }) });

function contains(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => contains(child, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return node.type === type || contains(node.props.children, type);
}

function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : '';
}

afterEach(() => vi.unstubAllGlobals());

describe('the compare page when a fund cannot be read (#1059)', () => {
  it('says the data did not load, not that the scheme does not exist', async () => {
    service(503);
    const page = await open();
    expect(contains(page, DataUnavailable)).toBe(true);
    expect(text(page)).not.toContain('No mutual fund with scheme code');
  });

  it('says not found only when the service says there is no such scheme', async () => {
    service(404);
    const page = await open();
    expect(contains(page, DataUnavailable)).toBe(false);
    expect(text(page)).toContain('No mutual fund with scheme code 1, 2');
  });
});

describe('the compare page with more codes than it can show', () => {
  it('says that only the first three are compared', async () => {
    service(404);
    expect(text(await open('1,2,3,4'))).toContain('Only the first 3 funds in this link are compared.');
    expect(text(await open('1,2,3'))).not.toContain('Only the first');
  });
});

describe('the compare page while the holdings are slow (#692)', () => {
  it('does not wait for them before showing the funds', async () => {
    user.id = 'local';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ scheme_code: 1, base_name: 'A Fund', fund_house: 'A Mutual Fund', category: 'Equity', plan: 'direct', option: 'growth' })))
    );
    const page = await open();
    user.id = null;
    expect(contains(page, Suspense)).toBe(true);
  }, 2000);
});
