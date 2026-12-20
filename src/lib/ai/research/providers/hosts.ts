// Sites that block automated readers on purpose. AGENTS.md: "don't bypass bot checks (e.g. BSE blocks automated downloads — supply a filing
// URL/text instead of spoofing a browser)". A provider that renders pages or rotates addresses would be exactly that, so these hosts are
// read only by our own plain, honest fetch; when that is refused the user is asked for the filing instead. The maintainer can change this list.

const NO_PROVIDER_DOMAINS: readonly string[] = ['bseindia.com', 'nseindia.com', 'nseindia.in'];

export function isNoProviderHost(rawUrl: string): boolean {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return NO_PROVIDER_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

export const NO_PROVIDER_REASON =
  'that site blocks automated readers on purpose, so it was not retried through another service. Ask the user to paste the filing link or its text.';
