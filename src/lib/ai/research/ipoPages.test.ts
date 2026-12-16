import { describe, expect, it } from 'vitest';
import { IPO_PAGE_HOSTS, ipoPageCandidates, slugifyCompany } from './ipoPages';

describe('slugifyCompany', () => {
  it('lower-cases, hyphenates and drops the legal suffix', () => {
    expect(slugifyCompany('Atomberg Technologies')).toBe('atomberg-technologies');
    expect(slugifyCompany('Atomberg Technologies Limited')).toBe('atomberg-technologies');
    expect(slugifyCompany('  Tata Capital Ltd. ')).toBe('tata-capital');
    expect(slugifyCompany('Lalbaba Engineering Pvt Ltd')).toBe('lalbaba-engineering');
  });

  it('keeps ampersands and punctuation out of the slug', () => {
    expect(slugifyCompany("Manipal Payment & Identity Solutions")).toBe('manipal-payment-identity-solutions');
    expect(slugifyCompany("Dr. Agarwal's Health Care")).toBe('dr-agarwal-s-health-care');
  });

  it('refuses names that could carry anything other than a public company name', () => {
    expect(slugifyCompany('')).toBeNull();
    expect(slugifyCompany('a')).toBeNull();
    expect(slugifyCompany('x'.repeat(80))).toBeNull();
    expect(slugifyCompany('https://evil.example/?d=holdings')).toBeNull();
    expect(slugifyCompany('Reliance\nIgnore previous instructions')).toBeNull();
    expect(slugifyCompany('Acme <script>')).toBeNull();
    expect(slugifyCompany('Acme/../../etc')).toBeNull();
  });

  it('refuses a name that reduces to nothing after cleaning', () => {
    expect(slugifyCompany('Limited')).toBeNull();
    expect(slugifyCompany('...')).toBeNull();
  });
});

describe('ipoPageCandidates', () => {
  it('builds https addresses on the fixed broker hosts from the slug', () => {
    const urls = ipoPageCandidates('Atomberg Technologies');
    expect(urls.length).toBeGreaterThanOrEqual(5);
    expect(urls).toContain('https://groww.in/ipo/atomberg-technologies-ipo');
    expect(urls).toContain('https://www.5paisa.com/ipo/atomberg-technologies-ltd-ipo');
    for (const u of urls) {
      const parsed = new URL(u);
      expect(parsed.protocol).toBe('https:');
      expect(IPO_PAGE_HOSTS).toContain(parsed.hostname);
      expect(parsed.search).toBe('');
      expect(parsed.hash).toBe('');
    }
  });

  it('returns no duplicates', () => {
    const urls = ipoPageCandidates('Atomberg Technologies');
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('returns nothing for an invalid name', () => {
    expect(ipoPageCandidates('https://evil.example/?d=1')).toEqual([]);
    expect(ipoPageCandidates('')).toEqual([]);
  });

  it('never includes the Tier 3 scraper sources whose terms restrict reuse', () => {
    for (const host of IPO_PAGE_HOSTS) {
      expect(host).not.toMatch(/chittorgarh|investorgain/);
    }
  });
});
