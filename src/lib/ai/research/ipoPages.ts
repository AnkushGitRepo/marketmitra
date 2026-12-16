// Candidate public IPO pages for a company, built in code (#544). The search backend can return only unopenable Google News links, so the model
// cannot always reach a broker RHP summary through search. These addresses are built from a public company name on a short, fixed list of broker
// hosts; the model never composes an address. Pure: no network. Which of them really open is checked by the caller.

/** Hosts whose public IPO pages follow a slug pattern. Not the Tier 3 scraper sources (chittorgarh / investorgain): their terms restrict reuse. */
export const IPO_PAGE_HOSTS: readonly string[] = [
  'groww.in',
  'www.angelone.in',
  'hdfcsky.com',
  'www.kotakneo.com',
  'www.5paisa.com',
  'www.indmoney.com',
  'www.bajajbroking.in',
];

const MAX_NAME_CHARS = 60;
const MIN_SLUG_CHARS = 2;
/** What a public company name can contain; anything else (a path, a query, a newline, a tag) is refused rather than cleaned. */
const NAME_CHARS = /^[A-Za-z0-9 .&'()-]+$/;
const LEGAL_SUFFIXES: ReadonlySet<string> = new Set(['limited', 'ltd', 'pvt', 'private']);

/** `Atomberg Technologies Ltd.` -> `atomberg-technologies`, or null when the name is not a plain company name. */
export function slugifyCompany(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < MIN_SLUG_CHARS || trimmed.length > MAX_NAME_CHARS || !NAME_CHARS.test(trimmed)) return null;
  const words = trimmed.toLowerCase().split(/\s+/);
  while (words.length > 1 && LEGAL_SUFFIXES.has((words[words.length - 1] ?? '').replace(/\./g, ''))) words.pop();
  const slug = words.join(' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length < MIN_SLUG_CHARS || LEGAL_SUFFIXES.has(slug)) return null;
  return slug;
}

type Pattern = (slug: string) => string;

const PATTERNS: readonly Pattern[] = [
  (s) => `https://groww.in/ipo/${s}-ipo`,
  (s) => `https://www.angelone.in/ipo/${s}-ipo`,
  (s) => `https://hdfcsky.com/ipo/${s}-ipo`,
  (s) => `https://www.kotakneo.com/ipo/${s}-ipo/`,
  (s) => `https://www.5paisa.com/ipo/${s}-ltd-ipo`,
  (s) => `https://www.indmoney.com/ipo/${s}-ltd-ipo`,
  (s) => `https://www.bajajbroking.in/ipo/${s}-limited-ipo`,
];

/** Addresses to check for a company's public IPO pages; empty for a name that is not a plain company name. */
export function ipoPageCandidates(companyName: string): string[] {
  const slug = slugifyCompany(companyName);
  if (!slug) return [];
  return [...new Set(PATTERNS.map((build) => build(slug)))];
}
