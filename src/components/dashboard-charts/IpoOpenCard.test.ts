import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { IpoOpenCard } from './IpoOpenCard';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const render = (openIpos: Parameters<typeof IpoOpenCard>[0]['openIpos']) =>
  renderToStaticMarkup(createElement(IpoOpenCard, { openIpos }));

describe('IpoOpenCard', () => {
  it('says the list is unavailable, not that no IPOs are open, when it could not be read', () => {
    const html = render(null);
    expect(html).toContain('IPO data is temporarily unavailable.');
    expect(html).not.toContain('No IPOs open');
  });

  it('says no IPOs are open when the list was read and is empty', () => {
    expect(render([])).toContain('No IPOs open for subscription right now.');
  });
});
