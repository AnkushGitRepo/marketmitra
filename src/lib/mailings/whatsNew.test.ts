import { describe, expect, it } from 'vitest';
import type { ChangelogRelease } from '@/lib/release/changelogView';
import { latestAnnounceable, whatsNewFromRelease } from './whatsNew';

const entry = (plainText: string, id = plainText.slice(0, 6)) => ({ id, breaking: false, tokens: [], plainText, references: [] });

const release = (over: Partial<ChangelogRelease> = {}): ChangelogRelease => ({
  id: '0.8.0',
  version: '0.8.0',
  date: '2026-12-20',
  yanked: false,
  isUnreleased: false,
  compareUrl: null,
  entryCount: 4,
  sections: [
    { category: 'Added', items: [entry('The Financials tab has a Table and Chart switch with loss colours and a tooltip that follows the cursor across the years.'), entry('Email categories you can switch on.')] },
    { category: 'Fixed', items: [entry('Alert emails now arrive in the designed layout.'), entry('The chart tooltip stays on screen on phones.')] },
  ],
  ...over,
});

const NOW = new Date('2026-12-23T00:00:00Z');

describe('latestAnnounceable', () => {
  it('picks the newest published release, skipping unreleased and yanked ones', () => {
    const view = [release({ id: 'u', version: 'Unreleased', isUnreleased: true, date: null }), release({ id: 'y', version: '0.9.0', yanked: true }), release()];
    expect(latestAnnounceable(view, NOW)?.version).toBe('0.8.0');
  });

  it('is null when the release is older than two weeks, so a late opt-in is not sent old news', () => {
    expect(latestAnnounceable([release({ date: '2026-12-01' })], NOW)).toBeNull();
    expect(latestAnnounceable([release({ date: '2026-12-10' })], NOW)?.version).toBe('0.8.0');
  });

  it('is null when there is nothing in it', () => {
    expect(latestAnnounceable([release({ sections: [], entryCount: 0 })], NOW)).toBeNull();
    expect(latestAnnounceable([], NOW)).toBeNull();
  });
});

describe('whatsNewFromRelease', () => {
  const content = whatsNewFromRelease(release());

  it('names the month and the version', () => {
    expect(content.month).toBe('December 2026');
    expect(content.title).toBe('What’s new in MarketMitra 0.8.0');
  });

  it('leads with the first thing added and lists the rest with their kind', () => {
    expect(content.featureTitle.length).toBeLessThanOrEqual(81);
    expect(content.featureBody).toContain('Table and Chart switch');
    expect(content.items.map((i) => i.title)).toEqual(['Added', 'Fixed', 'Fixed']);
    expect(content.items[0].body).toBe('Email categories you can switch on.');
  });

  it('keeps long entries short and caps the list', () => {
    const many = release({ sections: [{ category: 'Added', items: Array.from({ length: 12 }, (_, i) => entry(`Entry number ${i} ${'x'.repeat(400)}`, `e${i}`)) }] });
    const c = whatsNewFromRelease(many);
    expect(c.items.length).toBe(5);
    expect(c.items.every((i) => i.body.length <= 221)).toBe(true);
  });
});
