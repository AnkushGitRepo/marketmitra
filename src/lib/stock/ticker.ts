/** A listed symbol as the app accepts it in a URL: letters, digits and `& . _ -`, 1 to 20 characters. Nothing that could change a path (`/ ? # %`). */
const TICKER_PATTERN = /^[A-Za-z0-9&._-]{1,20}$/;

/** The upper-cased symbol, or null when the text is not a well-formed symbol. */
export function parseTicker(raw: string): string | null {
  const text = raw.trim();
  return TICKER_PATTERN.test(text) ? text.toUpperCase() : null;
}
