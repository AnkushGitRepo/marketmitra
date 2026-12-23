import { describe, expect, it } from 'vitest';
import { AVAILABLE_CATEGORIES, MAILING_CATEGORIES, MAILING_INFO, isMailingCategory, normalisePrefs } from './categories';

describe('mailing categories', () => {
  it('describes every category in plain words', () => {
    for (const c of MAILING_CATEGORIES) {
      expect(MAILING_INFO[c].label.length).toBeGreaterThan(3);
      expect(MAILING_INFO[c].description.length).toBeGreaterThan(20);
    }
  });

  it('only offers a category once something sends it', () => {
    expect(AVAILABLE_CATEGORIES).toEqual(['digest', 'mitra_summary', 'whats_new', 'promo']);
  });

  it('recognises only the four categories', () => {
    expect(isMailingCategory('digest')).toBe(true);
    expect(isMailingCategory('alerts')).toBe(false);
    expect(isMailingCategory(undefined)).toBe(false);
  });

  it('reads a missing or partial setting as off for everything: nothing is opt-out', () => {
    expect(normalisePrefs(undefined)).toEqual({ digest: false, mitra_summary: false, whats_new: false, promo: false });
    expect(normalisePrefs({ digest: true, promo: 'yes', other: true } as never)).toEqual({ digest: true, mitra_summary: false, whats_new: false, promo: false });
  });
});
