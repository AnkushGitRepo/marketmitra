// Shapes the "export my data" download (ADR 0038, 0123). Pure: the route gathers the data, this removes internal
// identifiers and anything that looks like a credential, and writes one versioned JSON document piece by piece, so a
// large account is never held as a single string.

const INTERNAL_KEYS = new Set(['userId']);
/** No exported object may carry a field named like this, whatever put it there (ADR 0123). */
export const FORBIDDEN_KEY = /key|secret|token|hash|webhook/i;

/** Deep copy without internal or credential-like fields; Dates become ISO strings, ObjectId-like values become strings. */
export function stripInternal(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripInternal);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toHexString === 'function') return String(obj);
    return Object.fromEntries(
      Object.entries(obj)
        .filter(([k]) => !INTERNAL_KEYS.has(k) && !FORBIDDEN_KEY.test(k))
        .map(([k, v]) => [k, stripInternal(v)])
    );
  }
  return value;
}

export const EXPORT_VERSION = 1;

export interface ExportInput {
  /** Fields already loaded: name to value. */
  readonly sections: Readonly<Record<string, unknown>>;
  /** Large fields, read one item at a time while the response is being sent: name to items. */
  readonly lists: Readonly<Record<string, AsyncIterable<unknown>>>;
}

const json = (value: unknown): string => JSON.stringify(stripInternal(value)) ?? 'null';

/** The export document as compact JSON, in pieces. */
export async function* exportChunks({ sections, lists }: ExportInput, now: Date): AsyncGenerator<string> {
  const header = {
    app: 'MarketMitra',
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    note: 'Your data only. Stored credentials and notification secrets are never exported. Uploaded files are under "files" as base64.',
  };
  yield JSON.stringify(header).slice(0, -1);
  for (const [name, value] of Object.entries(sections)) yield `,${JSON.stringify(name)}:${json(value)}`;
  for (const [name, items] of Object.entries(lists)) {
    yield `,${JSON.stringify(name)}:[`;
    let separator = '';
    for await (const item of items) {
      yield separator + json(item);
      separator = ',';
    }
    yield ']';
  }
  yield '}';
}

export function exportFilename(now: Date): string {
  return `marketmitra-export-${now.toISOString().slice(0, 10)}.json`;
}
