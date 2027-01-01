/** A link safe to put in an `<a href>`: http(s) only, else "#". Untrusted feeds
 * (news RSS, filings) can contain `javascript:` URLs, which would run script
 * on click. */
export function safeHref(raw: string | null | undefined): string {
  if (!raw) return '#';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? raw : '#';
  } catch {
    return '#';
  }
}

/** An in-app link safe to pass to Next `<Link>`: single-leading-slash relative paths only (rejects `//host`, `javascript:`, and external URLs). */
export function safeRelativeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  return trimmed;
}
