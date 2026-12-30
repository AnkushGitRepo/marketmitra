// Empty sector and industry lists from an outage must say so, not look like there are no options (#913).

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HistoricalStockSipCard } from '@/components/dashboard-charts/HistoricalStockSipCard';
import type { ScreenerFacets } from '@/lib/dashboard/screenerSchema';
import { FilterFields } from './FilterFields';
import { ScreenerSipView } from './ScreenerSipView';
import { ScreenerToolbar } from './ScreenerToolbar';

const DOWN: ScreenerFacets = { sectors: [], industries: [], unavailable: true };
const UP: ScreenerFacets = { sectors: ['IT'], industries: ['Software'] };
const SECTORS_DOWN = 'Sectors could not load';
const INDUSTRIES_DOWN = 'Industries could not load';

const draft = { q: '', sector: '', industry: '', board: 'all' as const };
const fields = (facets: ScreenerFacets) =>
  renderToStaticMarkup(createElement(FilterFields, { draft, facets, industries: facets.industries, onChange: vi.fn(), includeBasics: true }));
const toolbar = (facets: ScreenerFacets) =>
  renderToStaticMarkup(
    createElement(ScreenerToolbar, {
      draft, facets, industries: [], chips: [], activePresetId: null, fundamentalsReady: true, loading: false, error: null,
      onChange: vi.fn(), onPreset: vi.fn(), onRemoveChip: vi.fn(), onClear: vi.fn(),
    })
  );

describe('screener filters during an outage', () => {
  it('say the sector and industry lists could not load', () => {
    expect(fields(DOWN)).toContain(SECTORS_DOWN);
    expect(fields(DOWN)).toContain(INDUSTRIES_DOWN);
    expect(toolbar(DOWN)).toContain(SECTORS_DOWN);
  });

  it('say only the industries failed when the sector list is fine', () => {
    const html = fields({ ...UP, industries: [], industriesUnavailable: true });
    expect(html).toContain(INDUSTRIES_DOWN);
    expect(html).not.toContain(SECTORS_DOWN);
  });

  it('show the usual options when the service answered', () => {
    expect(fields(UP)).not.toContain('could not load');
    expect(toolbar(UP)).toContain('All sectors (1)');
  });

  it('says so on the Stock SIP tab and the dashboard card', () => {
    const view = renderToStaticMarkup(createElement(ScreenerSipView, { initialPage: { rows: [], total: 0 }, facets: DOWN }));
    expect(view).toContain(SECTORS_DOWN);
    const card = renderToStaticMarkup(createElement(HistoricalStockSipCard, { initialRows: [], sectors: [], sectorsUnavailable: true }));
    expect(card).toContain(SECTORS_DOWN);
  });
});
