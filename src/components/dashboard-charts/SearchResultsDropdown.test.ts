import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchResultsDropdown } from './SearchResultsDropdown';

const render = (extra: { unavailable?: boolean; loading?: boolean }) =>
  renderToStaticMarkup(createElement(SearchResultsDropdown, { results: [], loading: false, query: 'tcs', onSelect: () => {}, ...extra }));

describe('SearchResultsDropdown', () => {
  it('says nothing matched when the search answered with no rows', () => {
    expect(render({})).toContain('No NSE company or index matches');
  });

  it('says the search is unavailable instead of that nothing matched', () => {
    const html = render({ unavailable: true });
    expect(html).toContain('Search is unavailable right now');
    expect(html).not.toContain('matches');
  });

  it('shows the search in progress rather than an earlier failure', () => {
    expect(render({ unavailable: true, loading: true })).toContain('Searching');
  });
});
