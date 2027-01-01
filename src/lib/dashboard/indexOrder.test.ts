import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IndexQuoteOut } from './fundamentalsApi';
import { orderIndices, PREFERRED_INDEX_ORDER } from './indexOrder';

const ix = (name: string): IndexQuoteOut => ({ name, value: '1', change: '0', change_pct: '0', spark: [] });

function readTrackedIndexNames(): string[] {
  const py = readFileSync(path.join(process.cwd(), 'services/fundamentals-api/app/ingestion/indices.py'), 'utf8');
  const block = py.match(/TRACKED_INDICES[\s\S]*?=\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  return [...block.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]!);
}

describe('orderIndices (#715)', () => {
  it('matches the real index names served by fundamentals-api /indices', () => {
    expect(readTrackedIndexNames()).toEqual([...PREFERRED_INDEX_ORDER]);
  });

  it('orders preferred indices first regardless of input order, case, or extra spaces', () => {
    const input = [ix('india  vix'), ix('NIFTY MIDCAP'), ix('nifty bank'), ix('Sensex'), ix('NIFTY 50')];
    expect(orderIndices(input).map((r) => r.name)).toEqual(['NIFTY 50', 'Sensex', 'nifty bank', 'india  vix']);
    // Never mutates its input.
    expect(input[0]!.name).toBe('india  vix');
  });

  it('keeps unknown indices in original order and respects limit', () => {
    const input = [ix('OTHER B'), ix('SENSEX'), ix('OTHER A')];
    expect(orderIndices(input, 3).map((r) => r.name)).toEqual(['SENSEX', 'OTHER B', 'OTHER A']);
    expect(orderIndices(input, 2).map((r) => r.name)).toEqual(['SENSEX', 'OTHER B']);
  });
});
