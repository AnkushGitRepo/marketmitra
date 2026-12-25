import { describe, expect, it } from 'vitest';
import { EXPORT_VERSION, exportChunks, exportFilename, stripInternal } from './exportData';

const NOW = new Date('2026-11-10T10:00:00Z');

async function* items<T>(...values: T[]) {
  yield* values;
}

const build = async (input: Parameters<typeof exportChunks>[0]) => {
  let out = '';
  for await (const chunk of exportChunks(input, NOW)) out += chunk;
  return out;
};

describe('stripInternal', () => {
  it('removes userId at any depth and leaves the rest', () => {
    expect(stripInternal({ userId: 'u1', symbol: 'TCS', nested: [{ userId: 'u1', qty: 2 }] })).toEqual({
      symbol: 'TCS',
      nested: [{ qty: 2 }],
    });
  });

  it('removes anything named like a credential', () => {
    expect(stripInternal({ apiKey: 'a', clientSecret: 'b', inputTokens: 1, inputHash: 'c', slackWebhookEnc: 'd', name: 'n' })).toEqual({ name: 'n' });
  });

  it('turns dates into ISO strings and id-like objects into strings', () => {
    const id = { toHexString: () => 'abc', toString: () => 'abc' };
    expect(stripInternal({ at: new Date('2026-01-02T03:04:05Z'), _id: id })).toEqual({ at: '2026-01-02T03:04:05.000Z', _id: 'abc' });
  });

  it('passes primitives and null through', () => {
    expect(stripInternal(null)).toBeNull();
    expect(stripInternal(5)).toBe(5);
    expect(stripInternal('x')).toBe('x');
  });
});

describe('exportChunks', () => {
  it('writes one compact, versioned document with every section and list', async () => {
    const out = await build({ sections: { holdings: [{ symbol: 'TCS' }], settings: null }, lists: { conversations: items({ n: 1 }, { n: 2 }), files: items() } });
    expect(out).not.toContain('\n');
    expect(JSON.parse(out)).toMatchObject({
      app: 'MarketMitra',
      version: EXPORT_VERSION,
      exportedAt: '2026-11-10T10:00:00.000Z',
      holdings: [{ symbol: 'TCS' }],
      settings: null,
      conversations: [{ n: 1 }, { n: 2 }],
      files: [],
    });
  });

  it('never leaks a userId, and does not mutate its input', async () => {
    const sections = { holdings: [{ userId: 'u1', symbol: 'TCS' }] };
    const out = await build({ sections, lists: { conversations: items({ userId: 'u1' }) } });
    expect(out).not.toContain('userId');
    expect(out).toContain('TCS');
    expect(sections.holdings[0]).toEqual({ userId: 'u1', symbol: 'TCS' });
  });
});

describe('exportFilename', () => {
  it('uses the date', () => expect(exportFilename(NOW)).toBe('marketmitra-export-2026-11-10.json'));
});
