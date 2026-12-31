// An outage must read as "unavailable" on both Stock SIP surfaces, never as "no data" (#888).

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HistoricalStockSipCard } from '@/components/dashboard-charts/HistoricalStockSipCard';
import type { StockSipPage, StockSipRow } from '@/lib/screener/sipSchema';
import { ScreenerSipView } from './ScreenerSipView';

const facets = { sectors: [], industries: [] };
const view = (initialPage: StockSipPage) =>
  renderToStaticMarkup(createElement(ScreenerSipView, { initialPage, facets }));
const card = (initialRows: StockSipRow[] | null) =>
  renderToStaticMarkup(createElement(HistoricalStockSipCard, { initialRows, sectors: [] }));

describe('Stock SIP tab', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not tell hosted users to run the refresh script (#912)', () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_MODE', 'hosted');
    const html = view({ rows: [], total: 0 });
    expect(html).toContain('No stocks match these filters');
    expect(html).not.toContain('refresh_stock_sips');
  });

  it('says the data is unavailable and offers a retry, with no match count', () => {
    const html = view({ rows: [], total: 0, unavailable: true });
    expect(html).toContain('Stock SIP data is not available right now');
    expect(html).toContain('Try again');
    expect(html).not.toContain('No Stock SIP records match');
    expect(html).not.toContain('stocks matching');
  });

  it('says it is loading, not that nothing matches, when the server sent no rows to start with (#686)', () => {
    const html = renderToStaticMarkup(createElement(ScreenerSipView, { initialPage: null, facets }));
    expect(html).toContain('Loading SIP returns');
    expect(html).not.toContain('No Stock SIP records match');
    expect(html).not.toContain('stocks matching');
  });

  it('still says nothing matches when the service answered with no rows', () => {
    const html = view({ rows: [], total: 0 });
    expect(html).toContain('No Stock SIP records match');
    expect(html).not.toContain('not available');
  });
});

describe('dashboard Stock SIP card', () => {
  it('shows an error with a retry when the server rows could not be loaded', () => {
    const html = card(null);
    expect(html).toContain('Stock SIP data is not available right now');
    expect(html).toContain('Try again');
    expect(html).not.toContain('post-close batch sync');
  });

  it('keeps the post-close note when the service answered with no rows', () => {
    expect(card([])).toContain('post-close batch sync');
  });
});
