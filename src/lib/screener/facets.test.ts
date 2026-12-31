import { describe, expect, it } from 'vitest';
import { facetsFor, facetsQuery } from './facets';

const base = { sectors: ['IT', 'Banks'], industries: ['Software', 'Private Bank'] };
const none = { sector: '', industry: '' };

describe('facetsQuery', () => {
  it('needs no request for the lists the page was rendered with', () => {
    expect(facetsQuery('', 'all')).toBeNull();
  });

  it('follows the chosen board and sector (#686)', () => {
    expect(facetsQuery('', 'sme')).toBe('board=sme');
    expect(facetsQuery('IT', 'all')).toBe('sector=IT&board=all');
  });
});

describe('facetsFor', () => {
  it('uses the reply for the current choice', () => {
    const reply = { sectors: ['IT'], industries: ['Software'] };
    expect(facetsFor(base, { query: 'board=sme', facets: reply }, 'board=sme', none)).toEqual(reply);
    expect(facetsFor(base, { query: 'board=sme', facets: reply }, null, none)).toEqual(base);
  });

  it('never drops what is selected from its own list', () => {
    const reply = { sectors: ['IT'], industries: [] };
    const shown = facetsFor(base, { query: 'sector=Banks&board=sme', facets: reply }, 'sector=Banks&board=sme', { sector: 'Banks', industry: 'Private Bank' });
    expect(shown.sectors).toEqual(['Banks', 'IT']);
    expect(shown.industries).toEqual(['Private Bank']);
  });

  it('says the industries could not load, keeping the sectors', () => {
    const shown = facetsFor(base, { query: 'board=sme', facets: null }, 'board=sme', none);
    expect(shown).toMatchObject({ sectors: base.sectors, industries: [], industriesUnavailable: true });
  });

  it('ignores a reply for an earlier choice', () => {
    const stale = { query: 'board=sme', facets: { sectors: ['X'], industries: [] } };
    expect(facetsFor(base, stale, 'board=mainboard', none).industriesUnavailable).toBeUndefined();
  });
});
